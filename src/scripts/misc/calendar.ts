export const CALENDAR_TYPES = ["chat.skye.calendar", "chat.commet.calendar"];
export const SKYE_EVENT = "chat.skye.event";
export const CALENDARS_STATE = "chat.commet.calendars";
export const CALENDAR_CREATE = "chat.commet.calendar_create";
export const CALENDAR_EVENTS = "chat.commet.calendar_events";
export const CALENDAR_FORMAT = "chat.commet.calendar.event.rfc8984";

export const DAY = 86400000;

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";

export type Dialect = "skye" | "commet";

export type Rule = { frequency: Frequency; interval: number; count?: number; until?: number; days?: number[] };

export type CalendarEntry = {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  start: number;
  end: number;
  allDay: boolean;
  busy: boolean;
  rule?: Rule;
  eventId: string;
  sender: string;
  ts: number;
  remote: boolean;
  pending: boolean;
  dialect: Dialect;
  raw: Record<string, any>;
};

export type Occurrence = { entry: CalendarEntry; start: number; end: number; key: string };

export type Draft = { uid?: string; title: string; description: string; location: string; start: number; end: number; allDay: boolean; repeat: Frequency | "" };

type RawEvent = { event_id: string; sender: string; origin_server_ts: number; type: string; content: Record<string, any>; localStatus?: string; redacted?: boolean };

const WEEKDAYS = ["su", "mo", "tu", "we", "th", "fr", "sa"];

const offsets = new Map<string, Intl.DateTimeFormat>();

const offsetOf = (ms: number, zone: string) => {
  const format =
    offsets.get(zone) ??
    offsets.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })).get(zone)!;
  const part = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, +value]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) - Math.floor(ms / 1000) * 1000;
};

const zoned = (wall: number, zone: string) => {
  try {
    return wall - offsetOf(wall - offsetOf(wall, zone), zone);
  } catch {
    return wall;
  }
};

export const parseStart = (value: string, zone?: string) =>
  /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? Date.parse(value) : zone ? zoned(Date.parse(`${value.slice(0, 19)}Z`), zone) : new Date(value.slice(0, 19)).getTime();

export const parseDuration = (value: string) => {
  const [, sign, weeks, days, hours, minutes, seconds] = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value ?? "") ?? [];
  return (sign === "-" ? -1 : 1) * ((+(weeks ?? 0) * 7 + +(days ?? 0)) * DAY + +(hours ?? 0) * 3600000 + +(minutes ?? 0) * 60000 + +(seconds ?? 0) * 1000);
};

export const formatDuration = (ms: number) => {
  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / 3600000);
  const minutes = Math.round((ms % 3600000) / 60000);
  return `P${days ? `${days}D` : ""}${hours || minutes || !days ? `T${hours}H${minutes}M` : ""}`;
};

const pad = (value: number) => String(value).padStart(2, "0");

const floating = (ms: number) => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T00:00:00`;
};

export const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

export const addDays = (ms: number, days: number) => {
  const date = new Date(ms);
  date.setDate(date.getDate() + days);
  return date.getTime();
};

const addMonths = (ms: number, months: number) => {
  const date = new Date(ms);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  return date.getTime();
};

const readRule = (rules: any[] | undefined | null): Rule | undefined => {
  const rule = rules?.[0];
  const frequency = rule?.frequency === "montly" ? "monthly" : rule?.frequency;
  return ["daily", "weekly", "monthly", "yearly"].includes(frequency)
    ? {
        frequency,
        interval: Math.max(1, +(rule.interval ?? 1)),
        count: rule.count ?? undefined,
        until: typeof rule.until === "number" ? rule.until : rule.until ? parseStart(rule.until) : undefined,
        days: (rule.byDay?.map((day: { day: string }) => WEEKDAYS.indexOf(day.day)) ?? rule.days)?.filter((day: number) => day >= 0),
      }
    : undefined;
};

const firstOf = (map: Record<string, any> | undefined) => Object.values(map ?? {})[0];

const entryOf = (raw: Record<string, any>, kind: string | undefined, source: RawEvent, remote: boolean): CalendarEntry | null => {
  const start = typeof raw?.start === "string" ? parseStart(raw.start, raw.timeZone) : NaN;
  if (!raw?.uid || Number.isNaN(start)) return null;
  const length = Math.max(0, parseDuration(raw.duration ?? "PT0S"));
  const allDay = raw.showWithoutTime === true || (length > 0 && length % DAY === 0 && start === startOfDay(start));
  const place = firstOf(raw.locations);
  return {
    uid: raw.uid,
    title: raw.title || "",
    description: raw.description || undefined,
    location: place?.name ?? place?.title ?? firstOf(raw.virtualLocations)?.uri ?? undefined,
    start,
    end: start + length,
    allDay,
    busy: kind === "unavailability",
    rule: readRule(raw.recurrenceRules),
    eventId: source.event_id,
    sender: source.sender,
    ts: source.origin_server_ts,
    remote,
    pending: !!source.localStatus && source.localStatus !== "sent",
    dialect: "commet",
    raw,
  };
};

const skyeOf = (source: RawEvent): CalendarEntry | null => {
  const raw = source.content?.[SKYE_EVENT];
  return raw && Number.isFinite(raw.start) && Number.isFinite(raw.end)
    ? {
        uid: source.event_id,
        title: raw.title || "",
        description: raw.description || undefined,
        location: raw.location || undefined,
        start: raw.start,
        end: Math.max(raw.start, raw.end),
        allDay: !!raw.all_day,
        busy: false,
        rule: readRule(raw.repeat && [raw.repeat]),
        eventId: source.event_id,
        sender: source.sender,
        ts: source.origin_server_ts,
        remote: false,
        pending: !!source.localStatus && source.localStatus !== "sent",
        dialect: "skye",
        raw,
      }
    : null;
};

export const isSkyeEvent = (event: { type: string; content: Record<string, any> }) => event.type === "m.room.message" && event.content?.msgtype === SKYE_EVENT;

export const collect = (events: RawEvent[], gone: (eventId: string) => boolean) => {
  const latest = new Map<string, CalendarEntry>();
  const live = events.filter((event) => !event.redacted && !gone(event.event_id));
  live.filter(isSkyeEvent).forEach((event) => {
    const entry = skyeOf(event);
    entry && latest.set(entry.eventId, entry);
  });
  live
    .filter((event) => event.type === CALENDAR_EVENTS && Array.isArray(event.content?.events))
    .toSorted((a, b) => a.origin_server_ts - b.origin_server_ts)
    .forEach((event) =>
      event.content.events
        .map((item: { type?: string; event: Record<string, any> }) => entryOf(item?.event, item?.type, event, !!event.content.remote_source_id))
        .forEach((entry: CalendarEntry | null) => entry && latest.set(`${entry.sender}\u0000${entry.uid}`, entry)),
    );
  return [...latest.values()];
};

const LIMIT = 2000;

const starts = (entry: CalendarEntry, from: number, to: number) => {
  const rule = entry.rule;
  if (!rule) return [entry.start];
  const length = entry.end - entry.start;
  const out: number[] = [];
  const weekly = rule.frequency === "weekly" && rule.days?.length;
  const step = (ms: number, n: number) =>
    rule.frequency === "daily" ? addDays(ms, n * rule.interval) : rule.frequency === "weekly" ? addDays(ms, (weekly ? 1 : 7 * rule.interval) * n) : addMonths(ms, n * (rule.frequency === "yearly" ? 12 : 1) * rule.interval);
  const anchorWeek = addDays(startOfDay(entry.start), -new Date(entry.start).getDay());
  const fits = (ms: number) => !weekly || (rule.days!.includes(new Date(ms).getDay()) && Math.round((addDays(startOfDay(ms), -new Date(ms).getDay()) - anchorWeek) / (7 * DAY)) % rule.interval === 0);
  let made = 0;
  for (let index = 0, at = entry.start; index < LIMIT && at < to && (!rule.until || at <= rule.until) && (!rule.count || made < rule.count); at = step(entry.start, ++index)) {
    if (!fits(at)) continue;
    made++;
    at + length >= from && out.push(at);
  }
  return out;
};

export const occurrences = (entries: CalendarEntry[], from: number, to: number): Occurrence[] =>
  entries
    .flatMap((entry) => starts(entry, from, to).map((start) => ({ entry, start, end: start + (entry.end - entry.start), key: `${entry.eventId}:${entry.uid}:${start}` })))
    .filter((item) => item.end > from || item.start >= from)
    .toSorted((a, b) => Number(b.entry.allDay) - Number(a.entry.allDay) || a.start - b.start || a.entry.title.localeCompare(b.entry.title));

export const onDay = (item: Occurrence, day: number) => {
  const next = addDays(day, 1);
  return item.start < next && (item.end > day || (item.start >= day && item.end === item.start));
};

export const toRfc = (draft: Draft, previous?: Record<string, any>) => {
  const { start, end } = bounds(draft);
  const { timeZone: _zone, recurrenceRules: _rules, locations: _locations, description: _description, ...rest } = previous ?? {};
  return {
    ...rest,
    "@type": "Event",
    uid: draft.uid ?? crypto.randomUUID(),
    updated: new Date().toISOString().slice(0, 19) + "Z",
    title: draft.title.trim(),
    start: draft.allDay ? floating(start) : new Date(start).toISOString().slice(0, 19) + "Z",
    duration: formatDuration(end - start),
    ...(draft.allDay && draft.repeat ? { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } : {}),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    ...(draft.location.trim() ? { locations: { main: { "@type": "Location", name: draft.location.trim() } } } : {}),
    ...(draft.repeat ? { recurrenceRules: [{ "@type": "RecurrenceRule", frequency: draft.repeat }] } : {}),
  };
};

const bounds = (draft: Draft) => {
  const start = draft.allDay ? startOfDay(draft.start) : draft.start;
  return { start, end: draft.allDay ? addDays(startOfDay(draft.end), 1) : Math.max(draft.end, draft.start) };
};

export const skyeEvent = (draft: Draft) => ({
  title: draft.title.trim(),
  ...bounds(draft),
  all_day: draft.allDay,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  ...(draft.location.trim() ? { location: draft.location.trim() } : {}),
  ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
  ...(draft.repeat ? { repeat: { frequency: draft.repeat, interval: 1 } } : {}),
});

export const skyeContent = (rootId: string, draft: Draft, body: string) => ({
  msgtype: SKYE_EVENT,
  body,
  [SKYE_EVENT]: skyeEvent(draft),
  "m.relates_to": { event_id: rootId, rel_type: "m.reference" },
});

export const calendarContent = (rootId: string, event: Record<string, any>) => ({
  "m.relates_to": { event_id: rootId, rel_type: "m.reference" },
  format: CALENDAR_FORMAT,
  events: [{ event }],
});

export const draftOf = (entry: CalendarEntry): Draft => ({
  uid: entry.uid,
  title: entry.title,
  description: entry.description ?? "",
  location: entry.location ?? "",
  start: entry.start,
  end: entry.allDay ? addDays(entry.end, -1) : entry.end,
  allDay: entry.allDay,
  repeat: entry.rule?.frequency ?? "",
});

export const blankDraft = (day: number): Draft => {
  const now = new Date();
  const base = new Date(day);
  base.setHours(now.getHours() + 1, 0, 0, 0);
  return { title: "", description: "", location: "", start: base.getTime(), end: base.getTime() + 3600000, allDay: false, repeat: "" };
};

export const monthGrid = (month: number, weekStart: number) => {
  const first = new Date(month);
  first.setDate(1);
  first.setHours(0, 0, 0, 0);
  const lead = (first.getDay() - weekStart + 7) % 7;
  const origin = addDays(first.getTime(), -lead);
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, index) => addDays(origin, index));
};

export const weekStartOf = (locale?: string) => {
  try {
    const info = (new Intl.Locale(locale ?? navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } });
    return ((info.getWeekInfo?.() ?? info.weekInfo)?.firstDay ?? 1) % 7;
  } catch {
    return 1;
  }
};
