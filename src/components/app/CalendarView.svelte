<script lang="ts" module>
  export type Rsvp = "going" | "maybe" | "declined";
  export type RsvpState = Record<Rsvp, string[]> & { own?: Rsvp };
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { flip } from "svelte/animate";
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { addDays, blankDraft, DAY, draftOf, monthGrid, occurrences, onDay, startOfDay, weekStartOf, type CalendarEntry, type Draft, type Frequency, type Occurrence } from "../../scripts/misc/calendar";
  import { haze } from "../../scripts/misc/haze";
  import { menu } from "../../scripts/misc/entitymenu.svelte";
  import { copied } from "../../scripts/stores/toast";
  import { MENU_ICONS, ROOM_ICONS } from "../../scripts/misc/icons";
  import { hueOf } from "../../scripts/matrix/utilities/profile";
  import { profile } from "../../scripts/misc/usermenu";
  import { lightbox } from "../../scripts/stores/lightbox";
  import { fluid } from "../auth/motion";
  import { SETTINGS_ICONS } from "../settings/icons";
  import Avatar from "../ui/Avatar.svelte";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import Skeleton from "../ui/Skeleton.svelte";
  import SortPill from "../ui/SortPill.svelte";
  import Toggle from "../ui/Toggle.svelte";

  type Mode = "week" | "month" | "year" | "upcoming" | "past";
  type Repeat = Frequency | "none";

  let {
    entries,
    loading,
    canPost,
    senderOf,
    canEdit,
    rsvpOf,
    onrsvp,
    onopen,
    onsave,
    ondelete,
    replies,
  }: {
    entries: CalendarEntry[];
    loading: boolean;
    canPost: boolean;
    senderOf: (userId: string) => { name: string; avatar?: string };
    canEdit: (entry: CalendarEntry) => boolean;
    rsvpOf: (entry: CalendarEntry) => RsvpState;
    onrsvp: (entry: CalendarEntry, choice: Rsvp) => void;
    onopen: (entry: CalendarEntry) => void;
    onsave: (draft: Draft, entry?: CalendarEntry) => Promise<unknown>;
    ondelete: (entry: CalendarEntry) => void;
    replies: Snippet<[CalendarEntry]>;
  } = $props();

  const MODES: Mode[] = ["week", "month", "year", "upcoming", "past"];
  const REPEATS: Repeat[] = ["none", "daily", "weekly", "monthly", "yearly"];
  const CHOICES: Rsvp[] = ["going", "maybe", "declined"];
  const CHIPS = 3;

  const text = (key: string) => getLocalisedText(undefined, "calendar", key) as string;
  const weekStart = weekStartOf();
  const today = () => startOfDay(Date.now());

  let mode = $state<Mode>("month");
  let month = $state(today());
  let selected = $state(today());
  let reading = $state<{ uid: string; sender: string; start: number } | null>(null);
  let editing = $state<{ draft: Draft; entry?: CalendarEntry } | null>(null);
  let busy = $state(false);

  const paged = $derived(mode === "week" || mode === "month" || mode === "year");
  const weekOf = (ms: number) => addDays(startOfDay(ms), -((new Date(ms).getDay() - weekStart + 7) % 7));
  const year = $derived(new Date(month).getFullYear());
  const months = $derived(Array.from({ length: 12 }, (_, index) => new Date(year, index, 1).getTime()));
  const days = $derived(mode === "week" ? Array.from({ length: 7 }, (_, index) => addDays(weekOf(month), index)) : monthGrid(month, weekStart));
  const earliest = $derived(Math.min(today(), ...entries.map((entry) => startOfDay(entry.start))));
  const from = $derived(mode === "year" ? months[0] : paged ? days[0] : mode === "past" ? earliest : today());
  const to = $derived(mode === "year" ? new Date(year + 1, 0, 1).getTime() : paged ? addDays(days[days.length - 1], 1) : mode === "past" ? Date.now() : addDays(today(), 120));
  const shown = $derived(occurrences(entries, from, to));
  const dayItems = (day: number) => shown.filter((item) => onDay(item, day));
  const picked = $derived(dayItems(selected));
  const agenda = $derived(
    Object.entries(Object.groupBy(mode === "past" ? shown.filter((item) => item.end <= Date.now() || item.start < today()).toReversed() : shown, (item) => String(Math.max(startOfDay(item.start), from)))).map(([day, items]) => [+day, items!] as const),
  );
  const open = $derived(reading && entries.find((entry) => entry.uid === reading!.uid && entry.sender === reading!.sender));

  $effect(() => void (open && onopen(open)));

  const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options);
  const monthLabel = $derived(fmt({ month: "long", year: "numeric" }).format(month));
  const title = $derived(
    mode === "week" ? fmt({ day: "numeric", month: "short", year: "numeric" }).formatRange(days[0], days[6]) : mode === "month" ? monthLabel : mode === "year" ? String(year) : text(mode === "past" ? "history" : "upcoming"),
  );
  const monthName = fmt({ month: "long" });
  const weekdays = Array.from({ length: 7 }, (_, index) => fmt({ weekday: "short" }).format(new Date(2024, 0, 7 + ((weekStart + index) % 7))));
  const time = fmt({ hour: "numeric", minute: "2-digit" });
  const longDay = fmt({ weekday: "long", day: "numeric", month: "long" });

  const span = (item: Pick<Occurrence, "start" | "end" | "entry">) =>
    item.entry.allDay
      ? item.end - item.start > DAY ? `${longDay.format(item.start)} – ${longDay.format(item.end - DAY)}` : text("all_day")
      : startOfDay(item.start) === startOfDay(item.end) || item.end === item.start ? `${time.format(item.start)}${item.end > item.start ? ` – ${time.format(item.end)}` : ""}` : `${longDay.format(item.start)}, ${time.format(item.start)} – ${longDay.format(item.end)}, ${time.format(item.end)}`;

  const shift = (step: number) => {
    const date = new Date(month);
    mode === "week" ? date.setDate(date.getDate() + 7 * step) : (date.setDate(1), date.setMonth(date.getMonth() + step * (mode === "year" ? 12 : 1)));
    month = date.getTime();
  };

  const jumpToday = () => ((month = today()), (selected = today()));
  const pick = (day: number) => ((selected = day), mode === "month" && new Date(day).getMonth() !== new Date(month).getMonth() && (month = day));
  const zoom = (day: number) => ((selected = day), (month = day), (mode = "month"));
  const read = (item: Occurrence) => (reading = { uid: item.entry.uid, sender: item.entry.sender, start: item.start });

  const compose = (day = selected) => (editing = { draft: blankDraft(day) });
  const edit = (entry: CalendarEntry) => (editing = { draft: draftOf(entry), entry });
  const save = () => {
    const current = editing;
    if (!current?.draft.title.trim() || busy) return;
    busy = true;
    onsave(current.draft, current.entry)
      .then(() => ((selected = startOfDay(current.draft.start)), (month = selected), (editing = null)))
      .finally(() => (busy = false));
  };

  const dateValue = (ms: number) => {
    const date = new Date(ms);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const timeValue = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
  const withDate = (ms: number, value: string) => {
    const [year, monthIndex, day] = value.split("-").map(Number);
    return value ? new Date(ms).setFullYear(year, monthIndex - 1, day) : ms;
  };
  const withTime = (ms: number, value: string) => {
    const [hours, minutes] = value.split(":").map(Number);
    return value ? new Date(ms).setHours(hours, minutes, 0, 0) : ms;
  };
  const setStart = (next: number) => editing && ((editing.draft.end = next + (editing.draft.end - editing.draft.start)), (editing.draft.start = next));

  const dayMenu = (day: number) => () => [
    ...(canPost ? [{ id: "calendar-new", label: text("new_on").replace("{day}", longDay.format(day)), icon: MENU_ICONS.add, run: () => compose(day) }] : []),
    { id: "calendar-select", label: text("view_day"), icon: ROOM_ICONS.calendar, run: () => pick(day) },
    { id: "calendar-today", label: text("go_today"), icon: MENU_ICONS.jump, disabled: day === today(), run: jumpToday },
  ];

  const eventMenu = (item: Occurrence) => () => [
    { id: "calendar-open", label: text("open"), icon: MENU_ICONS.open, run: () => read(item) },
    { id: "calendar-copy", label: text("copy_title"), icon: MENU_ICONS.copy, disabled: !item.entry.title, run: () => copied(item.entry.title) },
    ...(canEdit(item.entry)
      ? [
          { id: "calendar-edit", label: text("edit"), icon: MENU_ICONS.edit, run: () => edit(item.entry) },
          { id: "calendar-delete", label: text("delete"), icon: MENU_ICONS.delete, danger: true, separated: true, run: () => ondelete(item.entry) },
        ]
      : []),
  ];

  const onkeydown = (event: KeyboardEvent) =>
    event.key === "Escape" && (open || editing) && !$lightbox && !event.defaultPrevented && !document.querySelector("[role=menu], [role=dialog]") && (editing ? (editing = null) : (reading = null), event.preventDefault());
</script>

<svelte:window {onkeydown} />

{#snippet chip(item: Occurrence, compact: boolean)}
  <button type="button" class="chip row-nw align-centre gap-xs ghost press" class:all-day={item.entry.allDay} class:busy={item.entry.busy} class:compact class:pending={item.entry.pending} style:--hue={hueOf(item.entry.sender)} use:menu={eventMenu(item)} onclick={(event) => (event.stopPropagation(), read(item))}>
    {#if !item.entry.allDay}<span class="dot" aria-hidden="true"></span>{/if}
    {#if !compact && !item.entry.allDay}<span class="when">{time.format(item.start)}</span>{/if}
    <span class="truncate">{item.entry.title || text("untitled")}</span>
  </button>
{/snippet}

{#snippet row(item: Occurrence)}
  {@const sender = senderOf(item.entry.sender)}
  <button type="button" class="item row-nw align-centre gap-md ghost press" class:pending={item.entry.pending} style:--hue={hueOf(item.entry.sender)} use:menu={eventMenu(item)} onclick={() => read(item)}>
    <span class="bar" aria-hidden="true"></span>
    <span class="col gap-xs min-0 flex-max">
      <span class="bold truncate strong">{item.entry.title || text("untitled")}</span>
      <span class="xs faint truncate">{span(item)}{item.entry.location ? ` · ${item.entry.location}` : ""}</span>
    </span>
    <Avatar name={sender.name} url={sender.avatar} size="24px" radius="50%" />
  </button>
{/snippet}

<div class="calendar flex-max min-0">
  {#if editing}
    {@const draft = editing.draft}
    <section class="sheet col" in:haze={{ blur: 8, scale: 0.98, duration: 360 }}>
      <header class="top-bar row-nw align-centre gap-sm">
        <button type="button" class="back row-nw align-centre gap-xs sm bold ghost press" onclick={() => (editing = null)}><Icon d={SETTINGS_ICONS.back} size={16} />{text("calendar")}</button>
      </header>
      <form class="editor col gap-lg" onsubmit={(event) => (event.preventDefault(), save())}>
        <!-- svelte-ignore a11y_autofocus -->
        <input class="title headline" type="text" maxlength="200" autofocus placeholder={text("title")} aria-label={text("title")} bind:value={draft.title} />
        <div class="fields col">
          <div class="field row-nw align-centre gap-md">
            <span class="glyph-sm row centre"><Icon d={ROOM_ICONS.calendar} size={18} /></span>
            <span class="flex-max">{text("all_day")}</span>
            <Toggle checked={draft.allDay} label={text("all_day")} onchange={(value) => (draft.allDay = value)} />
          </div>
          <div class="field row align-centre gap-md">
            <span class="label xs faint">{text("starts")}</span>
            <input class="pickable" type="date" aria-label={text("starts")} value={dateValue(draft.start)} onchange={(event) => setStart(withDate(draft.start, event.currentTarget.value))} />
            {#if !draft.allDay}<input class="pickable" type="time" aria-label={text("start_time")} value={timeValue(draft.start)} onchange={(event) => setStart(withTime(draft.start, event.currentTarget.value))} />{/if}
          </div>
          <div class="field row align-centre gap-md">
            <span class="label xs faint">{text("ends")}</span>
            <input class="pickable" type="date" aria-label={text("ends")} min={dateValue(draft.start)} value={dateValue(draft.end)} onchange={(event) => (draft.end = Math.max(draft.start, withDate(draft.end, event.currentTarget.value)))} />
            {#if !draft.allDay}<input class="pickable" type="time" aria-label={text("end_time")} value={timeValue(draft.end)} onchange={(event) => (draft.end = Math.max(draft.start, withTime(draft.end, event.currentTarget.value)))} />{/if}
          </div>
          <div class="field col gap-sm">
            <span class="label xs faint">{text("repeat")}</span>
            <SortPill options={REPEATS} bind:sort={() => draft.repeat || "none", (value) => (draft.repeat = value === "none" ? "" : value)} floating={false} scrolling label={text("repeat")} labelOf={(option) => text(`repeat_${option}`)} />
          </div>
          <label class="field row-nw align-centre gap-md">
            <span class="glyph-sm row centre"><Icon d={MENU_ICONS.location} size={18} /></span>
            <input class="plain flex-max" type="text" maxlength="200" placeholder={text("location")} bind:value={draft.location} />
          </label>
          <label class="field row-nw gap-md multiline">
            <span class="glyph-sm row centre"><Icon d={MENU_ICONS.article} size={18} /></span>
            <textarea class="plain flex-max" rows="4" maxlength="4000" placeholder={text("description")} bind:value={draft.description}></textarea>
          </label>
        </div>
        <footer class="row-nw align-centre gap-sm">
          {#if editing.entry}<Button variant="quiet-danger" icon={MENU_ICONS.delete} onclick={() => (editing?.entry && ondelete(editing.entry), (editing = null), (reading = null))}>{text("delete")}</Button>{/if}
          <span class="flex-max"></span>
          <Button variant="quiet" onclick={() => (editing = null)}>{text("cancel")}</Button>
          <Button variant="primary" type="submit" icon={ROOM_ICONS.calendar} disabled={!draft.title.trim()} loading={busy}>{text(editing.entry ? "save" : "create")}</Button>
        </footer>
      </form>
    </section>
  {:else if open && reading}
    {@const sender = senderOf(open.sender)}
    {@const rsvp = rsvpOf(open)}
    {@const item = { entry: open, start: reading.start, end: reading.start + (open.end - open.start) }}
    <article class="sheet col" in:haze={{ blur: 8, scale: 0.98, duration: 360 }}>
      <header class="top-bar row-nw align-centre gap-sm">
        <button type="button" class="back row-nw align-centre gap-xs sm bold ghost press" onclick={() => (reading = null)}><Icon d={SETTINGS_ICONS.back} size={16} />{text("calendar")}</button>
        <span class="flex-max"></span>
        {#if canEdit(open)}<Button variant="quiet" icon={MENU_ICONS.edit} aria-label={text("edit")} onclick={() => edit(open)} />{/if}
      </header>
      <div class="scroller col flex-max min-0 edge-fade">
        <div class="lead col gap-md" style:--hue={hueOf(open.sender)}>
          <span class="date-tile col centre" aria-hidden="true">
            <span class="xs bold">{fmt({ month: "short" }).format(item.start)}</span>
            <span class="day-num">{new Date(item.start).getDate()}</span>
          </span>
          <h2 class="headline">{open.title || text("untitled")}</h2>
          <div class="facts col gap-sm">
            <span class="fact row-nw align-centre gap-sm"><Icon d={ROOM_ICONS.calendar} size={16} /><span>{longDay.format(item.start)} · {span(item)}</span></span>
            {#if open.rule}<span class="fact row-nw align-centre gap-sm"><Icon d={MENU_ICONS.retry} size={16} /><span>{text(`repeat_${open.rule.frequency}`)}</span></span>{/if}
            {#if open.location}<span class="fact row-nw align-centre gap-sm"><Icon d={MENU_ICONS.location} size={16} /><span class="selectable">{open.location}</span></span>{/if}
            <span class="fact row-nw align-centre gap-sm">
              <button type="button" class="ghost press row" aria-label={sender.name} use:profile={{ userId: open.sender }}><Avatar name={sender.name} url={sender.avatar} size="20px" radius="50%" /></button>
              <span>{text("hosted_by").replace("{name}", sender.name)}</span>
            </span>
          </div>
          {#if open.description}<p class="copy selectable">{open.description}</p>{/if}
          {#if !open.remote}
            <div class="rsvp row-nw gap-xs" role="group" aria-label={text("rsvp")}>
              {#each CHOICES as choice (choice)}
                <button type="button" class="answer col centre ghost press" class:own={rsvp.own === choice} aria-pressed={rsvp.own === choice} onclick={() => onrsvp(open, choice)}>
                  <span class="sm bold">{text(choice)}</span>
                  <span class="xs faint">{rsvp[choice].length}</span>
                </button>
              {/each}
            </div>
            {#if rsvp.going.length}
              <div class="guests row-nw align-centre">
                {#each rsvp.going.slice(0, 8) as userId (userId)}
                  {@const guest = senderOf(userId)}
                  <button type="button" class="guest ghost press row" aria-label={guest.name} use:profile={{ userId }}><Avatar name={guest.name} url={guest.avatar} size="28px" radius="50%" /></button>
                {/each}
                {#if rsvp.going.length > 8}<span class="xs faint more">+{rsvp.going.length - 8}</span>{/if}
              </div>
            {/if}
          {/if}
        </div>
        <div class="replies col flex-max min-0">
          {#key open.eventId}{@render replies(open)}{/key}
        </div>
      </div>
    </article>
  {:else}
    <div class="board" in:haze={{ blur: 8, scale: 0.98, duration: 360 }}>
      <div class="column col gap-md">
        <div class="toolbar row-nw align-centre gap-sm">
          <span class="nav row-nw align-centre">
            <Button variant="quiet" icon={SETTINGS_ICONS.back} aria-label={text("previous")} disabled={!paged} onclick={() => shift(-1)} />
            <Button variant="quiet" icon={ROOM_ICONS.chevron} aria-label={text("next")} disabled={!paged} onclick={() => shift(1)} />
          </span>
          <h2 class="month truncate">{title}</h2>
          <button type="button" class="today sm bold ghost press" onclick={jumpToday}>{text("today")}</button>
          <span class="gap flex-max"></span>
          <SortPill options={MODES} bind:sort={mode} floating={false} scrolling label={text("view")} labelOf={text} />
          {#if canPost}<Button variant="primary" icon={MENU_ICONS.add} onclick={() => compose()}><span class="add-label">{text("new")}</span></Button>{/if}
        </div>

        {#if loading && !entries.length}
          <Skeleton kind="posts" count={4} />
        {:else if mode === "year"}
          <div class="year">
            {#each months as first (first)}
              <section class="mini col gap-xs" class:current={new Date(first).getMonth() === new Date().getMonth() && year === new Date().getFullYear()}>
                <button type="button" class="mini-title sm bold ghost press" onclick={() => zoom(first)}>{monthName.format(first)}</button>
                <div class="mini-grid">
                  {#each weekdays as name (name)}<span class="mini-weekday faint" aria-hidden="true">{name.slice(0, 1)}</span>{/each}
                  {#each monthGrid(first, weekStart) as day (day)}
                    {@const count = dayItems(day).length}
                    {#if new Date(day).getMonth() === new Date(first).getMonth()}
                      <button type="button" class="mini-day ghost press" class:today={day === today()} class:busy={count > 0} style:--load={Math.min(count, 4)} aria-label={longDay.format(day)} use:menu={dayMenu(day)} onclick={() => zoom(day)}>{new Date(day).getDate()}</button>
                    {:else}
                      <span></span>
                    {/if}
                  {/each}
                </div>
              </section>
            {/each}
          </div>
        {:else if paged}
          <div class="split">
            <div class="grid" class:week={mode === "week"} role="grid" aria-label={title}>
              {#each weekdays as name (name)}<span class="weekday xs bold faint" role="columnheader">{name}</span>{/each}
              {#each days as day (day)}
                {@const items = dayItems(day)}
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
                <div class="cell col" role="gridcell" aria-selected={day === selected} class:outside={mode === "month" && new Date(day).getMonth() !== new Date(month).getMonth()} class:selected={day === selected} class:today={day === today()} use:menu={dayMenu(day)} onclick={() => pick(day)} ondblclick={() => canPost && compose(day)}>
                  <span class="num sm bold">{new Date(day).getDate()}</span>
                  <span class="chips col">
                    {#each mode === "week" ? items : items.slice(0, CHIPS) as item (item.key)}{@render chip(item, mode !== "week")}{/each}
                    {#if mode !== "week" && items.length > CHIPS}<span class="overflow xs faint">{text("more").replace("{count}", String(items.length - CHIPS))}</span>{/if}
                  </span>
                  <span class="dots row-nw" aria-hidden="true">{#each items.slice(0, 4) as item (item.key)}<span class="dot" style:--hue={hueOf(item.entry.sender)}></span>{/each}</span>
                </div>
              {/each}
            </div>
            <aside class="day col gap-sm">
              <header class="row-nw align-centre gap-sm">
                <span class="bold strong flex-max truncate">{longDay.format(selected)}</span>
                {#if canPost}<Button variant="quiet" icon={MENU_ICONS.add} aria-label={text("new")} onclick={() => compose()} />{/if}
              </header>
              {#if picked.length}
                <ol class="list col gap-xs">
                  {#each picked as item (item.key)}<li animate:flip={{ duration: 360, easing: fluid }} in:haze>{@render row(item)}</li>{/each}
                </ol>
              {:else}
                <p class="sm faint quiet">{text("nothing")}</p>
              {/if}
            </aside>
          </div>
        {:else if agenda.length}
          <ol class="list col gap-lg">
            {#each agenda as [day, items] (day)}
              <li class="col gap-xs" in:haze>
                <span class="xs bold faint group" class:today={day === today()}>{day === today() ? text("today") : longDay.format(day)}</span>
                <ol class="list col gap-xs">{#each items as item (item.key)}<li>{@render row(item)}</li>{/each}</ol>
              </li>
            {/each}
          </ol>
        {:else}
          <div class="empty col centre gap-sm" in:haze>
            <span class="glyph row centre"><Icon d={ROOM_ICONS.calendar} size={28} /></span>
            <p class="lg bold">{text(mode === "past" ? "past_empty_title" : "empty_title")}</p>
            <p class="sm muted">{text(mode === "past" ? "past_empty_body" : "empty_body")}</p>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .calendar {
    position: relative;
    display: grid;
    min-height: 0;
    container-type: inline-size;
  }

  .board,
  .sheet,
  .scroller {
    grid-area: 1 / 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }

  .sheet {
    display: flex;
    overflow: hidden;
  }

  .column {
    width: min(100%, 1100px);
    margin: 0 auto;
    padding: var(--azure-spacing-lg) var(--azure-spacing-md);
  }

  .toolbar {
    min-width: 0;
  }

  .nav {
    flex: none;
    margin-left: -6px;
  }

  .month {
    margin: 0;
    min-width: 0;
    font-size: 20px;
    font-weight: 700;
    color: var(--colours-text-strong);
  }

  .today {
    flex: none;
    height: 30px;
    padding: 0 12px;
    border-radius: var(--azure-radius-pill);
    color: var(--colours-text-muted);
    background-color: var(--colours-surface);
    transition:
      color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .today:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    gap: var(--azure-spacing-md);
    align-items: start;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
  }

  .weekday {
    padding: 0 8px 4px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .cell {
    gap: 4px;
    min-height: 104px;
    min-width: 0;
    padding: 6px;
    border-radius: var(--azure-radius-md);
    background-color: var(--colours-surface);
    cursor: pointer;
    transition:
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      box-shadow 240ms cubic-bezier(0.32, 0.72, 0, 1),
      opacity 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .cell:hover {
    background-color: var(--colours-surface-hover);
  }

  .cell.outside {
    opacity: 0.45;
  }

  .cell.selected {
    box-shadow: inset 0 0 0 2px var(--colours-accent);
  }

  .num {
    display: grid;
    place-items: center;
    align-self: flex-start;
    min-width: 26px;
    height: 26px;
    padding: 0 6px;
    border-radius: var(--azure-radius-pill);
    color: var(--colours-text-muted);
  }

  .cell.today .num {
    color: var(--colours-on-accent, white);
    background-color: var(--colours-accent);
  }

  .chips {
    gap: 2px;
    min-width: 0;
  }

  .chip {
    width: 100%;
    min-width: 0;
    height: 22px;
    padding: 0 6px;
    border-radius: 6px;
    font-size: var(--text-xs);
    text-align: left;
    color: var(--colours-text-strong);
    transition:
      background-color 200ms cubic-bezier(0.32, 0.72, 0, 1),
      scale 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .chip:hover {
    background-color: hsl(var(--hue) 70% 60% / 0.16);
  }

  .chip.all-day {
    font-weight: 600;
    color: hsl(var(--hue) 80% 82%);
    background-color: hsl(var(--hue) 60% 50% / 0.24);
  }

  .chip.busy {
    background-image: repeating-linear-gradient(135deg, transparent 0 4px, rgb(255 255 255 / 0.06) 4px 8px);
  }

  .pending {
    opacity: 0.55;
  }

  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: hsl(var(--hue) 70% 62%);
  }

  .when {
    flex: none;
    color: var(--colours-text-muted);
  }

  .overflow {
    padding: 0 6px;
  }

  .dots {
    display: none;
    gap: 3px;
    justify-content: center;
  }

  .day {
    position: sticky;
    top: 0;
    padding: var(--azure-spacing-md);
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-surface);
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .item {
    width: 100%;
    padding: 10px 12px;
    border-radius: var(--azure-radius-md);
    text-align: left;
    background-color: var(--colours-surface);
    transition: background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .day .item {
    background-color: var(--colours-background);
  }

  .item:hover,
  .day .item:hover {
    background-color: var(--colours-surface-hover);
  }

  .bar {
    flex: none;
    align-self: stretch;
    width: 4px;
    border-radius: 2px;
    background-color: hsl(var(--hue) 70% 62%);
  }

  .strong {
    color: var(--colours-text-strong);
  }

  .quiet {
    margin: 0;
    padding: var(--azure-spacing-sm) 0;
  }

  .group {
    padding: 0 4px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .group.today {
    color: var(--colours-accent);
  }

  .top-bar {
    width: min(100%, 760px);
    margin: 0 auto;
    padding: var(--azure-spacing-md) var(--azure-spacing-lg) 0;
  }

  .back {
    padding: 0;
    color: var(--colours-text-muted);
    transition: color var(--azure-duration-fast) var(--azure-ease-out);
  }

  .back:hover {
    color: var(--colours-text-strong);
  }

  .lead,
  .editor {
    width: min(100%, 760px);
    margin: 0 auto;
    padding: var(--azure-spacing-md) var(--azure-spacing-lg);
    color: var(--colours-text-strong);
  }

  .editor {
    overflow-y: auto;
  }

  .date-tile {
    width: 56px;
    height: 60px;
    border-radius: var(--azure-radius-md);
    color: hsl(var(--hue) 80% 82%);
    background-color: hsl(var(--hue) 60% 50% / 0.2);
    text-transform: uppercase;
  }

  .day-num {
    font-size: 24px;
    font-weight: 700;
    line-height: 1;
  }

  .headline {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .facts {
    color: var(--colours-text-muted);
  }

  .fact :global(svg) {
    flex: none;
  }

  .copy {
    margin: 0;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .rsvp {
    padding: 4px;
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-surface);
  }

  .answer {
    flex: 1;
    gap: 2px;
    padding: 8px;
    border-radius: var(--azure-radius-md);
    color: var(--colours-text-muted);
    transition:
      color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .answer:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  .answer.own {
    color: var(--colours-text-strong);
    background-color: var(--colours-accent-faint);
  }

  .guests {
    padding-left: 6px;
  }

  .guest {
    margin-left: -6px;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--colours-background);
  }

  .more {
    padding-left: 8px;
  }

  .replies {
    position: relative;
    width: min(100%, 760px);
    margin: 0 auto;
  }

  .title {
    width: 100%;
    padding: 0;
    border: 0;
    outline: none;
    font: inherit;
    font-size: 24px;
    font-weight: 700;
    color: var(--colours-text-strong);
    background: none;
  }

  .fields {
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-surface);
  }

  .field {
    min-height: 52px;
    padding: 10px var(--azure-spacing-md);
  }

  .field + .field {
    border-top: 1px solid var(--colours-outline-hairline);
  }

  .label {
    min-width: 48px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .glyph-sm {
    flex: none;
    color: var(--colours-text-muted);
  }

  .pickable,
  .plain {
    font: inherit;
    color: var(--colours-text-strong);
    border: 0;
    outline: none;
    background: none;
    color-scheme: dark;
  }

  .pickable {
    height: 32px;
    padding: 0 10px;
    border-radius: var(--azure-radius-pill);
    background-color: var(--colours-background);
  }

  .plain {
    min-width: 0;
    padding: 0;
    line-height: 24px;
    resize: vertical;
  }

  .multiline .glyph-sm {
    height: 24px;
  }

  .empty {
    min-height: 50vh;
    text-align: center;
    color: var(--colours-text-strong);
  }

  .empty p {
    margin: 0;
  }

  .glyph {
    width: 64px;
    height: 64px;
    border-radius: 30%;
    color: var(--colours-accent);
    background-color: var(--colours-accent-faint);
  }

  .grid.week .cell {
    min-height: 280px;
  }

  .year {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: var(--azure-spacing-md);
  }

  .mini {
    padding: var(--azure-spacing-sm) var(--azure-spacing-md) var(--azure-spacing-md);
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-surface);
  }

  .mini-title {
    align-self: flex-start;
    margin-left: -8px;
    padding: 4px 8px;
    border-radius: var(--azure-radius-pill);
    color: var(--colours-text-strong);
    transition: background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .mini-title:hover {
    background-color: var(--colours-surface-hover);
  }

  .mini.current .mini-title {
    color: var(--colours-accent);
  }

  .mini-grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 2px;
    text-align: center;
  }

  .mini-weekday {
    font-size: 10px;
    font-weight: 700;
  }

  .mini-day {
    aspect-ratio: 1;
    border-radius: 50%;
    font-size: var(--text-xs);
    color: var(--colours-text-muted);
    transition:
      background-color 200ms cubic-bezier(0.32, 0.72, 0, 1),
      color 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .mini-day:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  .mini-day.busy {
    font-weight: 700;
    color: var(--colours-text-strong);
    background-color: color-mix(in oklab, var(--colours-accent) calc(var(--load) * 12%), transparent);
  }

  .mini-day.today {
    color: var(--colours-on-accent, white);
    background-color: var(--colours-accent);
  }

  @container (max-width: 860px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }

    .day {
      position: static;
    }
  }

  @container (max-width: 600px) {
    .cell {
      min-height: 52px;
      align-items: center;
      padding: 4px 2px;
    }

    .chips {
      display: none;
    }

    .grid.week .cell {
      min-height: 72px;
    }

    .dots {
      display: flex;
    }

    .weekday {
      padding: 0 0 4px;
      text-align: center;
    }

    .toolbar {
      flex-wrap: wrap;
      row-gap: var(--azure-spacing-sm);
    }

    .gap {
      flex-basis: 100%;
    }

    .toolbar :global(:is(.sorter, .modes)) {
      flex: 1;
    }
  }
</style>
