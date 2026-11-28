import { getScrollAnchor } from "./scroll";
import type { PasswordPrompt } from "../matrix/utilities/auth";
import { markdownToContent } from "../misc/formatting";
import { mentionsOf, mentionsUser, pillMarkdown, type Pill } from "../misc/mentions";
import { derived, get, writable } from "svelte/store";
import { isMatrixError } from "../api/client";
import {
  createRoomStore,
  getDirectMessages,
  getOrphanRooms,
  getSpaceTrees,
  getUnreadTotals,
  isVisible,
  isUnread,
  unreadCountOf,
  type RoomStore,
} from "../matrix/rooms";
import { DeviceId as WasmDeviceId, UserId as WasmUserId } from "@matrix-org/matrix-sdk-crypto-wasm";
import { clearSession, loadSession, SIGNOUT_REASON_KEY, logout, sessionRequest } from "../matrix/session";
import { clearSnapshot, readSnapshot, writeSnapshot } from "../matrix/cache";
import {
  clearSyncToken,
  FILTER_KEY,
  createSync,
  type SyncHandle,
  type SyncOptions,
} from "../matrix/sync";
import {
  clearCryptoStore,
  createCrypto,
  type CryptoHandle,
  type RestoreProgress,
} from "../matrix/crypto";
import {
  initialVerification,
  type VerificationState,
} from "../matrix/verification";
import { withTitle } from "../misc/posts";
import { createTimeline, type TimelineHandle } from "../matrix/timeline";
import type {
  CryptoHooks,
  EventId,
  MatrixEvent,
  SyncResponse,
  RoomId,
  RoomMember,
  RoomSummary,
  Session,
  SyncState,
  TimelineEvent,
  UserId,
} from "../matrix/types";

export type Presence = "online" | "unavailable" | "offline";

export type PresenceDetails = {
  presence: Presence;
  statusMessage?: string;
  lastActiveAgo?: number;
  receivedAt: number;
  currentlyActive?: boolean;
  fetched?: boolean;
};

export type Profile = {
  userId: UserId;
  displayName?: string;
  avatarUrl?: string;
};

export const session = writable<Session | null>(null);
export const syncState = writable<SyncState>("stopped");
export const rooms = writable<Record<RoomId, RoomSummary>>({});
export const currentRoomId = writable<RoomId | null>(null);
export const currentTimeline = writable<TimelineEvent[]>([]);
export const currentSpaceId = writable<RoomId | null>(null);
export const synced = writable(false);
export const sessionExpired = writable(false);
export const presence = writable<Record<UserId, Presence>>({});
export const presenceDetails = writable<Record<UserId, PresenceDetails>>({});
export const joinedMembers = writable<Record<RoomId, Record<UserId, RoomMember>>>(
  {},
);
export const ownProfile = writable<Profile | null>(null);
export const canLoadOlder = writable(true);
export const restoreOpen = writable(false);
export const detached = writable(false);
export const canLoadNewer = writable(false);
export type ReadReceipt = { eventId: EventId; ts: number };
export const typingUsers = writable<Record<RoomId, UserId[]>>({});
export const readReceipts = writable<Record<RoomId, Record<UserId, ReadReceipt>>>({});
export const verification = writable<VerificationState>(initialVerification);

type AccountDataHook = (events: { type: string; content?: Record<string, unknown> }[]) => void;

const accountDataHooks = new Set<AccountDataHook>();

export const registerAccountDataHook = (hook: AccountDataHook) => {
  accountDataHooks.add(hook);
};

export const registerNotesHook = registerAccountDataHook;

type LiveSyncHook = (response: SyncResponse) => void;

const liveSyncHooks = new Set<LiveSyncHook>();

export const registerLiveSyncHook = (hook: LiveSyncHook) => {
  liveSyncHooks.add(hook);
};

const syncHooks = new Set<LiveSyncHook>();

export const registerSyncHook = (hook: LiveSyncHook) => {
  syncHooks.add(hook);
  return () => void syncHooks.delete(hook);
};

type ToDeviceHook = (event: MatrixEvent) => void;

const toDeviceHooks = new Set<ToDeviceHook>();

export const registerToDeviceHook = (hook: ToDeviceHook) => {
  toDeviceHooks.add(hook);
};

export const sendEncryptedToDevice = (type: string, targets: { userId: UserId; deviceId: string }[], content: Record<string, unknown>) =>
  cryptoHandle?.sendEncryptedToDevice(type, targets, content) ?? Promise.resolve();

export const decryptPreview = async (event: MatrixEvent, roomId: RoomId) => {
  if (event.type !== "m.room.encrypted") return event;
  if (!crypto.decryptEvent) return null;
  return Promise.resolve(crypto.decryptEvent(event, roomId)).catch(() => null);
};

const RESTORED_PREFIX = "history_restored";

const restoredKey = () => {
  const active = get(session);
  return active ? `${RESTORED_PREFIX}:${active.userId}:${active.deviceId}` : null;
};

const readRestored = () => {
  try {
    const key = restoredKey();
    return !!key && localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
};

export const historyRestored = writable(false);

const markHistoryRestored = () => {
  historyRestored.set(true);
  try {
    const key = restoredKey();
    if (key) localStorage.setItem(key, "1");
  } catch {}
};

verification.subscribe((state) => {
  if (state.phase === "restored") queueMicrotask(markHistoryRestored);
});

session.subscribe(() => queueMicrotask(() => historyRestored.set(readRestored())));

export const spaces = derived(rooms, ($rooms) => getSpaceTrees($rooms));
export const directMessages = derived(rooms, ($rooms) =>
  getDirectMessages($rooms),
);
export const orphanRooms = derived(rooms, ($rooms) => getOrphanRooms($rooms));
export const currentRoom = derived([rooms, currentRoomId], ([$rooms, $id]) =>
  $id ? ($rooms[$id] ?? null) : null,
);
export const currentSpace = derived(
  [spaces, currentSpaceId],
  ([$spaces, $id]) => $spaces.find((tree) => tree.space.roomId === $id) ?? null,
);
export const undecryptable = derived(
  [currentTimeline, historyRestored],
  ([$timeline, $restored]) =>
    !$restored && $timeline.some((event) => event.decryptionFailed),
);
export const directUnread = derived(directMessages, ($dms) =>
  getUnreadTotals($dms),
);

let sync: SyncHandle | null = null;
let roomStore: RoomStore | null = null;
let crypto: CryptoHooks = {};
let cryptoHandle: CryptoHandle | null = null;
const timelines: Record<RoomId, TimelineHandle> = {};
const KEPT_TIMELINES = 40;
const KEPT_EVENTS = 150;
let unsubscribeTimeline: (() => void) | null = null;

type ContextView = {
  roomId: RoomId;
  events: TimelineEvent[];
  start: string | null;
  end: string | null;
  busy: Promise<boolean> | null;
};

let context: ContextView | null = null;

const showContext = (view: ContextView) => {
  currentTimeline.set(view.events);
  canLoadOlder.set(view.start !== null);
  canLoadNewer.set(true);
};

const WINDOW = 150;
const STEP = 50;
let anchor: EventId | null = null;

const HIDDEN_RELATIONS = new Set(["m.replace", "m.annotation"]);
const counts = (event: TimelineEvent) => isVisible(event) && !HIDDEN_RELATIONS.has(event.content?.["m.relates_to"]?.rel_type);
const marksOf = (events: TimelineEvent[]) => events.flatMap((event, index) => (counts(event) ? [index] : []));
let span = WINDOW;

const slotOf = (events: TimelineEvent[], marks: number[]) => {
  const at = anchor ? events.findIndex((event) => event.event_id === anchor) : -1;
  const slot = at === -1 ? -1 : marks.findIndex((mark) => mark >= at);
  return slot === -1 ? Math.max(0, marks.length - span) : slot;
};

const topOf = (events: TimelineEvent[]) => {
  const marks = marksOf(events);
  const slot = slotOf(events, marks);
  return slot ? marks[slot] : 0;
};

const showLive = (timeline: TimelineHandle) => {
  const events = timeline.getEvents();
  const marks = marksOf(events);
  const slot = slotOf(events, marks);
  const open = slot + span < marks.length;
  anchor = open ? events[marks[slot]].event_id : null;
  currentTimeline.set(events.slice(slot ? marks[slot] : 0, open ? marks[slot + span] : events.length));
  canLoadOlder.set(slot > 0 || timeline.canPaginate());
  detached.set(open);
  canLoadNewer.set(open);
};

const moveWindow = (timeline: TimelineHandle, by: number) => {
  const events = timeline.getEvents();
  const marks = marksOf(events);
  const from = slotOf(events, marks);
  const next = Math.max(0, from + by);
  !get(detached) && by < 0 && (span = Math.min(WINDOW * 4, span + from - next));
  anchor = next < marks.length ? events[marks[next]].event_id : null;
  showLive(timeline);
};

const reveal = (timeline: TimelineHandle, eventId: EventId) => {
  const events = timeline.getEvents();
  const at = events.findIndex((event) => event.event_id === eventId);
  at !== -1 && at < topOf(events) && ((anchor = events[Math.max(0, at - 10)].event_id), showLive(timeline));
};

const leaveContext = () => {
  context = null;
  anchor = null;
  span = WINDOW;
  const roomId = get(currentRoomId);
  const timeline = roomId ? timelines[roomId] : undefined;
  timeline ? showLive(timeline) : (detached.set(false), canLoadNewer.set(false));
};
const receipts: Record<RoomId, EventId> = {};

export type UnreadMarker = { eventId: EventId; armed: boolean };
export const unreadMarkers = writable<Record<RoomId, UnreadMarker>>({});
export type UnreadDivider = { roomId: RoomId; eventId: EventId; after?: boolean; count?: number; ts?: number };
export const unreadDivider = writable<UnreadDivider | null>(null);

const MARKER_PREFIX = "skye:unread:";

const markerKey = (roomId: RoomId) => {
  const active = get(session);
  return active ? `${MARKER_PREFIX}${active.userId}:${roomId}` : null;
};

const loadMarkers = (userId: UserId) => {
  const prefix = `${MARKER_PREFIX}${userId}:`;
  const found: Record<RoomId, UnreadMarker> = {};
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const value = JSON.parse(localStorage.getItem(key) ?? "null");
      if (typeof value?.eventId === "string") found[key.slice(prefix.length)] = { eventId: value.eventId, armed: !!value.armed };
    }
  } catch {}
  unreadMarkers.set(found);
};

const saveMarker = (roomId: RoomId, marker: UnreadMarker | null) => {
  try {
    const key = markerKey(roomId);
    if (!key) return;
    if (marker) localStorage.setItem(key, JSON.stringify(marker));
    else localStorage.removeItem(key);
  } catch {}
};

const countFromMarker = (roomId: RoomId) => {
  const marker = get(unreadMarkers)[roomId];
  if (!marker) return undefined;
  const events = timelines[roomId]?.getEvents() ?? [];
  const index = events.findIndex((event) => event.event_id === marker.eventId);
  if (index === -1) return 1;
  return Math.max(1, events.slice(index).filter((event) => isVisible(event)).length);
};

const refreshLocalUnread = (roomId: RoomId) => roomStore?.setLocalUnread(roomId, countFromMarker(roomId));

const setMarker = (roomId: RoomId, marker: UnreadMarker | null) => {
  unreadMarkers.update((current) => {
    const next = { ...current };
    if (marker) next[roomId] = marker;
    else delete next[roomId];
    return next;
  });
  saveMarker(roomId, marker);
  refreshLocalUnread(roomId);
};

export const hasUnreadMarker = (roomId: RoomId) => !!get(unreadMarkers)[roomId];

export const markUnread = (roomId: RoomId, eventId?: EventId) => {
  const target =
    eventId ??
    (timelines[roomId]?.getEvents() ?? []).findLast((event) => isVisible(event) && !event.event_id.startsWith("~"))?.event_id ??
    get(rooms)[roomId]?.latestForeign?.eventId;
  if (!target) return false;
  unreadDivider.set(null);
  setMarker(roomId, { eventId: target, armed: false });
  const self = get(session)?.userId;
  const events = timelines[roomId]?.getEvents() ?? [];
  const names = [get(rooms)[roomId]?.members[self ?? ""]?.displayName ?? ""];
  const from = events.findIndex((event) => event.event_id === target);
  self && from >= 0 && events.slice(from).filter((event) => isVisible(event) && event.sender !== self && mentionsUser(event.content ?? {}, self, names)).forEach((event) => addLocalMention(roomId, event.event_id));
  return true;
};

export const clearUnreadMarker = (roomId: RoomId) => {
  if (!get(unreadMarkers)[roomId]) return;
  setMarker(roomId, null);
};

export const markAsRead = (roomId: RoomId | null = get(currentRoomId)) => {
  if (!roomId) return;
  clearUnreadMarker(roomId);
  if (get(unreadDivider)?.roomId === roomId) unreadDivider.set(null);
  markRoomRead(roomId);
};

let syncPresence: Presence = "online";

export const setSyncPresence = (value: Presence) => {
  syncPresence = value;
};

export const applyPresence = (events: { sender?: UserId; content: any }[], fetched = false) => {
  if (!events.length) return;

  presence.update((current) => ({
    ...current,
    ...Object.fromEntries(
      events
        .filter((event) => event.sender && event.content?.presence)
        .map((event) => [event.sender, event.content.presence as Presence]),
    ),
  }));

  const receivedAt = Date.now();

  presenceDetails.update((current) => ({
    ...current,
    ...Object.fromEntries(
      events
        .filter((event) => event.sender && event.content?.presence)
        .map((event) => [
          event.sender,
          {
            presence: event.content.presence as Presence,
            statusMessage: typeof event.content.status_msg === "string" ? event.content.status_msg : undefined,
            lastActiveAgo: typeof event.content.last_active_ago === "number" ? event.content.last_active_ago : undefined,
            currentlyActive: event.content.currently_active,
            receivedAt,
            fetched,
          } satisfies PresenceDetails,
        ]),
    ),
  }));
};

const applyEphemeral = (join: Record<RoomId, { ephemeral?: { events: { type: string; content: any }[] } }>) => {
  const typing: Record<RoomId, UserId[]> = {};
  const receipts: Record<RoomId, Record<UserId, ReadReceipt>> = {};

  for (const [roomId, room] of Object.entries(join)) {
    for (const event of room.ephemeral?.events ?? []) {
      if (event.type === "m.typing" && Array.isArray(event.content?.user_ids)) typing[roomId] = event.content.user_ids;
      if (event.type !== "m.receipt" || !event.content) continue;
      const target = (receipts[roomId] ??= {});
      for (const [eventId, kinds] of Object.entries<Record<string, Record<UserId, { ts?: number }>>>(event.content)) {
        for (const kind of ["m.read", "m.read.private"]) {
          for (const [userId, data] of Object.entries(kinds?.[kind] ?? {})) {
            const ts = typeof data?.ts === "number" ? data.ts : Date.now();
            if (!target[userId] || target[userId].ts <= ts) target[userId] = { eventId, ts };
          }
        }
      }
    }
  }

  if (Object.keys(typing).length) typingUsers.update((current) => ({ ...current, ...typing }));
  if (!Object.keys(receipts).length) return;
  readReceipts.update((current) => {
    const next = { ...current };
    for (const [roomId, users] of Object.entries(receipts)) {
      const merged = { ...next[roomId] };
      for (const [userId, receipt] of Object.entries(users))
        if (!merged[userId] || merged[userId].ts <= receipt.ts) merged[userId] = receipt;
      next[roomId] = merged;
    }
    return next;
  });
};

const PROFILE_KEY = "skye.profile";

const loadProfile = async (active: Session) => {
  const cached = (() => {
    try {
      const value = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null") as Profile | null;
      return value?.userId === active.userId ? value : null;
    } catch {
      return null;
    }
  })();
  cached && ownProfile.set(cached);

  const profile = await sessionRequest<{
    displayname?: string;
    avatar_url?: string;
  }>(active, {
    endpoint: `profile/${encodeURIComponent(active.userId)}`,
    method: "GET",
  }).catch(() => null);

  const next = profile ? { userId: active.userId, displayName: profile.displayname, avatarUrl: profile.avatar_url } : (cached ?? { userId: active.userId });
  ownProfile.set(next);
  try {
    profile && localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
  } catch {}
};

export const loadMembers = async (roomId: RoomId) => {
  const active = get(session);
  if (!active || get(joinedMembers)[roomId]) return get(joinedMembers)[roomId];

  const response = await sessionRequest<{
    joined?: Record<UserId, { display_name?: string; avatar_url?: string }>;
  }>(active, {
    endpoint: `rooms/${encodeURIComponent(roomId)}/joined_members`,
    method: "GET",
  }).catch(() => null);

  if (!response?.joined) return;

  joinedMembers.update((current) => ({
    ...current,
    [roomId]: Object.fromEntries(
      Object.entries(response.joined!).map(([userId, member]) => [
        userId,
        {
          userId,
          membership: "join",
          displayName: member.display_name,
          avatarUrl: member.avatar_url,
        },
      ]),
    ),
  }));

  return get(joinedMembers)[roomId];
};

const getEncryptionMembers = async (roomId: RoomId) => {
  const fetched = (await loadMembers(roomId)) ?? {};
  const synced = get(rooms)[roomId]?.members ?? {};
  const merged = { ...fetched, ...synced };

  return Object.values(merged)
    .filter((member) => member.membership === "join")
    .map((member) => member.userId);
};

const retryDecryption = (roomIds: RoomId[]) =>
  roomIds.forEach((roomId) => timelines[roomId]?.retryDecryption());

const startCrypto = (activeSession: Session) => {
  cryptoHandle = createCrypto({
    session: activeSession,
    getRoom: (roomId) => get(rooms)[roomId],
    getMembers: getEncryptionMembers,
    onKeysReceived: retryDecryption,
    onToDevice: (events) => events.forEach((event) => toDeviceHooks.forEach((hook) => queueMicrotask(() => hook(event)))),
    onStoreLocked: () => queueMicrotask(() => resetLockedStore()),
    onStoreLost: () => queueMicrotask(() => resetLockedStore(STORE_LOST_REASON)),
    onVerification: (state) => {
      verification.set(state);
      if (state.phase === "incoming") restoreOpen.set(true);
    },
  });

  cryptoHandle
    .getMachine()
    .then((machine) => machine?.getBackupKeys())
    .then((keys) => keys?.decryptionKey && markHistoryRestored())
    .catch(() => undefined);

  return cryptoHandle.hooks;
};

let cryptoClosing: Promise<void> = Promise.resolve();

let resettingStore = false;

const STORE_LOST_REASON = "store_lost";
const PROMPTED_PREFIX = "verify_prompted";

const resetLockedStore = async (reason?: string) => {
  const active = get(session);
  if (!active || resettingStore) return;
  resettingStore = true;

  if (reason) {
    try {
      sessionStorage.setItem(SIGNOUT_REASON_KEY, reason);
    } catch {}
  }

  await stopCrypto();
  stopMatrix();
  await Promise.all([logout(active), clearCryptoStore(active)]);
  clearSyncToken();
  clearSnapshot();
  sessionExpired.set(true);
  resettingStore = false;
};

const stopCrypto = () => {
  const handle = cryptoHandle;
  cryptoHandle = null;
  crypto = {};
  verification.set(initialVerification);
  if (handle) cryptoClosing = handle.close().catch(() => undefined);
  return cryptoClosing;
};

const promptVerification = async (activeSession: Session) => {
  const key = `${PROMPTED_PREFIX}:${activeSession.userId}:${activeSession.deviceId}`;
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    return;
  }

  const handle = cryptoHandle;
  const machine = await handle?.getMachine();
  if (!handle || !machine) return;
  await handle.processOutgoing().catch(() => undefined);
  if (cryptoHandle !== handle) return;

  const userId = new WasmUserId(activeSession.userId);
  const identity = await machine.getIdentity(userId).catch(() => undefined);
  if (!identity) return;

  const device = await machine
    .getDevice(userId, new WasmDeviceId(activeSession.deviceId))
    .catch(() => undefined);
  const trusted = !!device && device.isCrossSigningTrusted();
  if (trusted || cryptoHandle !== handle || get(historyRestored)) return;

  try {
    localStorage.setItem(key, "1");
  } catch {}
  restoreOpen.set(true);
};

export const getEncryptionStatus = async () => {
  const active = get(session);
  const handle = cryptoHandle;
  const machine = await handle?.getMachine();
  if (!active || !handle || !machine) return null;
  const userId = new WasmUserId(active.userId);
  const identity = await machine.getIdentity(userId).catch(() => undefined);
  const device = await machine.getDevice(userId, new WasmDeviceId(active.deviceId)).catch(() => undefined);
  return {
    crossSigning: !!identity,
    verified: !!device && device.isCrossSigningTrusted(),
    backup: await handle.hasBackup().catch(() => false),
    recovery: await handle.hasRecovery().catch(() => false),
  };
};

export const refreshOwnProfile = () => {
  const active = get(session);
  return active ? loadProfile(active) : Promise.resolve();
};

export const hasKeyBackup = async () =>
  (await cryptoHandle?.hasBackup()) ?? false;

export const restoreHistory = (
  secret: string,
  usePassphrase: boolean,
  onProgress?: (progress: RestoreProgress) => void,
) => {
  if (!cryptoHandle) throw new Error("No active Matrix session.");
  return cryptoHandle
    .restoreFromBackup(secret, usePassphrase, onProgress)
    .then((result) => {
      markHistoryRestored();
      return result;
    });
};

export const setupRecovery = (askPassword: PasswordPrompt) => {
  if (!cryptoHandle) throw new Error("No active Matrix session.");
  return cryptoHandle.setupRecovery(askPassword);
};

export const unlockRecovery = (secret: string) => {
  if (!cryptoHandle) throw new Error("No active Matrix session.");
  return cryptoHandle.unlockRecovery(secret).then((result) => (markHistoryRestored(), result));
};

export const startVerification = () => cryptoHandle?.verification.start();
export const acceptVerification = () => cryptoHandle?.verification.accept();
export const confirmVerification = () => cryptoHandle?.verification.confirm();
export const cancelVerification = () => cryptoHandle?.verification.cancel();
export const clearVerification = () => cryptoHandle?.verification.clear();

const dropRoomCache = (roomId: RoomId) => {
  delete timelines[roomId];
  delete receipts[roomId];
  delete pinnedCache[roomId];
  if (context?.roomId === roomId) context = null;
};

export const waitForRoom = (roomId: RoomId, signal?: AbortSignal) =>
  new Promise<RoomSummary>((resolve, reject) => {
    let stop: (() => void) | undefined;
    const finish = () => queueMicrotask(() => stop?.());
    stop = rooms.subscribe((current) => {
      const room = current[roomId];
      if (room?.membership !== "join") return;
      finish();
      resolve(room);
    });
    signal?.addEventListener("abort", () => {
      finish();
      reject(signal.reason);
    }, { once: true });
  });

export const addLocalMention = (roomId: RoomId, eventId: string) => roomStore?.addLocalMention(roomId, eventId);

export const getDirectRoomMap = () => roomStore?.getDirectRooms() ?? {};

export const getTimeline = (roomId: RoomId) => {
  const active = get(session);
  if (!active) throw new Error("No active Matrix session.");

  return (timelines[roomId] ??= createTimeline({
    session: active,
    roomId,
    crypto,
  }));
};

export const startMatrix = (
  activeSession: Session | null = loadSession(),
  options: Omit<SyncOptions, "session"> = {},
) => {
  if (!activeSession || sync) return sync;

  crypto = options.crypto ?? startCrypto(activeSession);
  session.set(activeSession);
  roomStore = createRoomStore(activeSession.userId);
  roomStore.on("change", (next) => rooms.set(next));
  loadMarkers(activeSession.userId);

  const account = new Map<string, { type: string; content?: Record<string, unknown> }>();
  let fresh = false;
  let saving: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    const since = sync?.getSinceToken();
    clearTimeout(saving);
    since && roomStore && writeSnapshot(activeSession.userId, { filter: FILTER_KEY, since, rooms: roomStore.getRooms(), account: [...account.values()] });
  };
  addEventListener("pagehide", save);
  const cached = options.since ? null : readSnapshot(activeSession.userId, FILTER_KEY);
  const handle = createSync({ ...options, crypto, session: activeSession, presence: () => syncPresence });
  sync = handle;
  handle.on("state", (state) => syncState.set(state));
  handle.on("error", (error) => {
    if (!isMatrixError(error, "M_UNKNOWN_TOKEN")) return;
    const softLogout = error.body.soft_logout === true;
    stopCrypto().then(() =>
      softLogout ? undefined : clearCryptoStore(activeSession),
    );
    clearSession();
    clearSyncToken();
    clearSnapshot(activeSession.userId);
    sessionExpired.set(true);
  });
  handle.on("sync", (response) => {
    const live = fresh;
    fresh = true;
    response.account_data?.events.forEach((event) => account.set(event.type, event));
    clearTimeout(saving);
    saving = setTimeout(save, live ? 5000 : 500);
    const safely = (run: () => void) => {
      try {
        run();
      } catch (error) {
        console.error("Sync hook failed", error);
      }
    };
    safely(() => roomStore?.applySync(response));
    if (!live) Object.keys(get(unreadMarkers)).forEach(refreshLocalUnread);
    syncHooks.forEach((hook) => safely(() => hook(response)));
    if (live) liveSyncHooks.forEach((hook) => safely(() => hook(response)));
    Object.keys(response.rooms?.leave ?? {}).forEach((id) => safely(() => dropRoomCache(id)));
    safely(() => applyPresence(response.presence?.events ?? []));
    safely(() => applyEphemeral(response.rooms?.join ?? {}));
    const accountData = response.account_data?.events ?? [];
    accountDataHooks.forEach((hook) => safely(() => hook(accountData)));
    if (!live) queueMicrotask(() => promptVerification(activeSession));
    synced.set(true);
  });
  handle.on("room_timeline", ({ roomId, events, limited, prevBatch }) => {
    const timeline =
      timelines[roomId] ??
      (roomId === get(currentRoomId) ? getTimeline(roomId) : undefined);
    const pending = timeline?.appendLive(events, limited, prevBatch);
    if (get(unreadMarkers)[roomId]) pending?.then(() => refreshLocalUnread(roomId));
  });
  const begin = (snapshot: Awaited<typeof cached>) => {
    if (sync !== handle) return;
    snapshot && (roomStore?.hydrate(snapshot.rooms), snapshot.account.forEach((event) => account.set(event.type, event)), roomStore?.applySync({ next_batch: snapshot.since, account_data: { events: snapshot.account } } as never), accountDataHooks.forEach((hook) => hook(snapshot.account)), synced.set(true));
    handle.start(snapshot?.since);
  };
  cached ? cached.then(begin, () => begin(null)) : begin(null);
  loadProfile(activeSession);

  return sync;
};

export const stopMatrix = () => {
  sync?.stop();
  stopCrypto();
  sync = null;
  unsubscribeTimeline?.();
  unsubscribeTimeline = null;
  Object.keys(timelines).forEach((roomId) => delete timelines[roomId]);
  context = null;
  detached.set(false);
  Object.keys(pinnedCache).forEach((roomId) => delete pinnedCache[roomId]);
  rooms.set({});
  currentTimeline.set([]);
  currentRoomId.set(null);
  joinedMembers.set({});
  presence.set({});
  presenceDetails.set({});
  typingUsers.set({});
  readReceipts.set({});
  unreadMarkers.set({});
  unreadDivider.set(null);
  ownProfile.set(null);
  synced.set(false);
  session.set(null);
};

export const signOut = async () => {
  const active = get(session) ?? loadSession();
  stopMatrix();
  clearSyncToken();
  clearSnapshot();
  await stopCrypto();
  await Promise.all([logout(active), clearCryptoStore(active)]);
};

export const selectRoom = async (roomId: RoomId | null) => {
  unsubscribeTimeline?.();
  unsubscribeTimeline = null;
  const previous = get(currentRoomId);
  const saved = previous && previous !== roomId ? getScrollAnchor(previous) : undefined;
  const leaving = previous && previous !== roomId ? timelines[previous] : undefined;
  leaving && setTimeout(() => get(currentRoomId) !== previous && leaving.trim(KEPT_EVENTS, saved && !saved.bottom ? saved.eventId : undefined), 1500);
  const markers = get(unreadMarkers);
  if (previous && previous !== roomId && markers[previous] && !markers[previous].armed)
    setMarker(previous, { ...markers[previous], armed: true });
  if (roomId && roomId !== previous) {
    const marker = get(unreadMarkers)[roomId];
    const summary = get(rooms)[roomId];
    const readFrom = summary?.readEventId ?? summary?.fullyRead;
    unreadDivider.set(
      marker?.armed
        ? { roomId, eventId: marker.eventId, count: summary?.localUnread }
        : !marker && summary && readFrom && isUnread(summary) && summary.latestForeign?.eventId !== readFrom
          ? { roomId, eventId: readFrom, after: true, count: unreadCountOf(summary), ts: summary.readTs || undefined }
          : null,
    );
    if (marker?.armed) setMarker(roomId, null);
  }
  currentRoomId.set(roomId);

  if (!roomId) return currentTimeline.set([]);

  const timeline = getTimeline(roomId);
  delete timelines[roomId];
  timelines[roomId] = timeline;
  Object.keys(timelines).slice(0, -KEPT_TIMELINES).forEach((id) => (delete timelines[id], delete pinnedCache[id]));
  context = null;
  anchor = null;
  span = WINDOW;
  showLive(timeline);
  unsubscribeTimeline = timeline.on("change", () => context || showLive(timeline));
  loadMembers(roomId);

  if (timeline.getEvents().length === 0 && timeline.canPaginate()) {
    await timeline.paginateBackwards().catch(() => false);
    if (get(currentRoomId) !== roomId) return;
    showLive(timeline);
  }

  markRoomRead(roomId);
};

export const markRoomRead = (roomId: RoomId | null = get(currentRoomId)) => {
  if (!roomId || get(unreadMarkers)[roomId]) return;

  roomStore?.markRead(roomId);

  const latest = getTimeline(roomId)
    .getEvents()
    .findLast((event) => !event.txnId || event.localStatus === "sent") ?? (get(rooms)[roomId]?.latestForeign ? { event_id: get(rooms)[roomId].latestForeign!.eventId } : undefined);

  if (
    !latest ||
    latest.event_id.startsWith("~") ||
    receipts[roomId] === latest.event_id
  )
    return;

  receipts[roomId] = latest.event_id;
  getTimeline(roomId)
    .sendReadReceipt(latest.event_id)
    .catch(() => delete receipts[roomId]);
};

export const retryMessage = (txnId: string) => {
  const roomId = get(currentRoomId);
  return roomId ? getTimeline(roomId).retry(txnId) : undefined;
};

export const selectSpace = (spaceId: RoomId | null) =>
  currentSpaceId.set(spaceId);

const pageContext = (view: ContextView, dir: "b" | "f") => {
  if (view.busy) return view.busy;
  const from = dir === "b" ? view.start : view.end;
  const timeline = getTimeline(view.roomId);

  view.busy = (async () => {
    if (from === null) {
      if (dir === "f") mergeContext(view, view.events.length);
      return false;
    }

    const page = await timeline.fetchPage(view.events, from, dir);
    if (context !== view) return false;

    if (dir === "b") {
      view.events = page.events;
      view.start = page.token;
      showContext(view);
      return page.token !== null;
    }

    const overlap = page.chunkIds.find((eventId) => timeline.hasEvent(eventId));
    view.events = page.events;
    view.end = page.token;

    if (overlap || page.token === null) {
      const cut = overlap ? view.events.findIndex((event) => event.event_id === overlap) : view.events.length;
      mergeContext(view, cut === -1 ? view.events.length : cut);
      return false;
    }

    showContext(view);
    return true;
  })()
    .catch((error) => {
      console.warn("Skye could not page the detached timeline", error);
      return false;
    })
    .finally(() => (view.busy = null));

  return view.busy;
};

const mergeContext = (view: ContextView, cut: number) => {
  const timeline = getTimeline(view.roomId);
  context = null;
  anchor = null;
  span = WINDOW;
  timeline.adoptOlder(view.events.slice(0, cut), view.start);
  view.roomId === get(currentRoomId) ? showLive(timeline) : (detached.set(false), canLoadNewer.set(false));
};

export const loadNewerMessages = () => {
  const roomId = get(currentRoomId);
  return context ? pageContext(context, "f") : Promise.resolve(!!roomId && !!anchor && (moveWindow(getTimeline(roomId), STEP), anchor !== null));
};

export const returnToPresent = () => leaveContext();

export const isDetached = () => context !== null || anchor !== null;

export const jumpToEvent = async (eventId: EventId) => {
  const roomId = requireRoom();
  const timeline = getTimeline(roomId);
  if (context?.events.some((event) => event.event_id === eventId)) return true;
  if (timeline.hasEvent(eventId)) {
    leaveContext();
    reveal(timeline, eventId);
    return true;
  }

  try {
    const loaded = await timeline.loadContext(eventId);
    if (get(currentRoomId) !== roomId) return false;

    const overlap = loaded.events.findIndex((event) => timeline.hasEvent(event.event_id));
    const view: ContextView = { roomId, ...loaded, busy: null };

    if (overlap !== -1) {
      context = view;
      mergeContext(view, overlap);
      reveal(timeline, eventId);
      return true;
    }

    context = view;
    detached.set(true);
    showContext(view);
    return true;
  } catch (error) {
    console.warn("Skye could not load message context", eventId, error);
    return false;
  }
};

export const loadOlderMessages = () => {
  const roomId = get(currentRoomId);
  if (!roomId) return Promise.resolve(false);
  if (context) return pageContext(context, "b");

  const timeline = getTimeline(roomId);
  const ready = topOf(timeline.getEvents()) > 0 ? Promise.resolve(true) : timeline.paginateBackwards().catch(() => false);
  return ready.then(() => get(currentRoomId) === roomId && !context && (moveWindow(timeline, -STEP), topOf(timeline.getEvents()) > 0 || timeline.canPaginate()));
};

export type ReplyTarget = { eventId: EventId; sender: UserId };

const requireRoom = () => {
  const roomId = get(currentRoomId);
  if (!roomId) throw new Error("No room selected.");
  return roomId;
};

const withReply = (content: Record<string, any>, reply?: ReplyTarget) => {
  if (!reply) return content;
  const mentions = content["m.mentions"] ?? {};
  const users = new Set<string>(mentions.user_ids ?? []);
  if (reply.sender !== get(session)?.userId) users.add(reply.sender);
  return {
    ...content,
    "m.relates_to": { "m.in_reply_to": { event_id: reply.eventId } },
    "m.mentions": { ...mentions, user_ids: [...users] },
  };
};

const textContent = (body: string, pills: Pill[], extra: string[] = []) => ({
  msgtype: "m.text",
  ...markdownToContent(body, pillMarkdown(body, pills)),
  "m.mentions": mentionsOf(pills, extra),
});

export type ThreadTarget = { rootId: EventId; latestId: EventId };

const withThread = (content: Record<string, any>, reply?: ReplyTarget, thread?: ThreadTarget) =>
  thread
    ? {
        ...withReply(content, reply),
        "m.relates_to": {
          rel_type: "m.thread",
          event_id: thread.rootId,
          is_falling_back: !reply,
          "m.in_reply_to": { event_id: reply?.eventId ?? thread.latestId },
        },
      }
    : withReply(content, reply);

export const sendMessage = (body: string, reply?: ReplyTarget, pills: Pill[] = [], thread?: ThreadTarget, msgtype = "m.text") =>
  getTimeline(requireRoom()).sendEvent("m.room.message", withThread({ ...textContent(body, pills), msgtype }, reply, thread));

export const sendPost = (title: string, body: string, pills: Pill[] = [], media?: Record<string, any>) =>
  getTimeline(requireRoom()).sendEvent("m.room.message", withTitle(title, textContent(body, pills), media));

export const sendText = (roomId: RoomId, body: string) => getTimeline(roomId).sendEvent("m.room.message", textContent(body, []));

export const sendRoomMessage = (
  content: Record<string, any>,
  reply?: ReplyTarget,
  roomId: RoomId = requireRoom(),
  thread?: ThreadTarget,
) =>
  getTimeline(roomId).sendEvent("m.room.message", withThread(content, reply, thread));

export const fetchThread = (rootId: EventId, list: TimelineEvent[], from?: string | null, roomId: RoomId = requireRoom()) =>
  getTimeline(roomId).fetchThread(rootId, list, from);

export const isRedacted = (eventId: EventId, roomId: RoomId = requireRoom()) =>
  getTimeline(roomId).isRedacted(eventId);

export const fetchThreads = (from?: string | null, roomId: RoomId = requireRoom()) =>
  getTimeline(roomId).fetchThreads(from);

export const editRoomMessage = (eventId: EventId, body: string, pills: Pill[] = [], extra: string[] = [], previous: string[] = []) => {
  const content = textContent(body, pills, extra) as Record<string, any>;
  const fresh = content["m.mentions"].user_ids.filter((userId: string) => !previous.includes(userId));
  const fallback: Record<string, any> = { ...content, body: `* ${content.body}`, "m.mentions": { ...content["m.mentions"], user_ids: fresh } };
  if (content.formatted_body) fallback.formatted_body = `* ${content.formatted_body}`;

  return getTimeline(requireRoom()).sendEvent("m.room.message", {
    ...fallback,
    "m.new_content": content,
    "m.relates_to": { rel_type: "m.replace", event_id: eventId },
  });
};

export const redactMessage = (eventId: EventId) =>
  getTimeline(requireRoom()).redact(eventId);

const pinnedCache: Record<RoomId, Record<EventId, Promise<TimelineEvent | null>>> = {};

export const fetchPinnedEvent = (roomId: RoomId, eventId: EventId) => {
  const cache = (pinnedCache[roomId] ??= {});

  return (cache[eventId] ??= (async () => {
    const timeline = getTimeline(roomId);
    const loaded = timeline.getEvents().find((event) => event.event_id === eventId);
    if (loaded && !loaded.decryptionFailed) return loaded;

    const event = await timeline.fetchEvent(eventId);
    if (event.decryptionFailed) {
      console.warn("Skye could not decrypt pinned event", eventId);
      delete cache[eventId];
    }
    return event;
  })().catch((error) => {
    console.warn("Skye could not load pinned event", eventId, error);
    delete cache[eventId];
    return null;
  }));
};

const updatePins = async (roomId: RoomId, change: (pinned: EventId[]) => EventId[]) => {
  const next = change(roomStore?.getRoom(roomId)?.pinned ?? []);

  try {
    await getTimeline(roomId).setPinned(next);
  } catch (error) {
    console.warn("Skye could not update pinned messages", roomId, error);
    throw error;
  }

  roomStore?.setPinned(roomId, next);
};

export const pinMessage = (eventId: EventId, roomId: RoomId = requireRoom()) =>
  updatePins(roomId, (pinned) => [...pinned.filter((id) => id !== eventId), eventId]);

export const unpinMessage = (eventId: EventId, roomId: RoomId = requireRoom()) =>
  updatePins(roomId, (pinned) => pinned.filter((id) => id !== eventId));

export const findInHistory = async (eventId: EventId, maxPages = 10) => {
  const roomId = requireRoom();
  const timeline = getTimeline(roomId);
  const has = () => timeline.getEvents().some((event) => event.event_id === eventId);

  for (let page = 0; page < maxPages && !has(); page++) {
    const more = await timeline.paginateBackwards().catch(() => false);
    canLoadOlder.set(timeline.canPaginate());
    if (!more && !has()) break;
  }

  return has();
};

export const sendRoomEvent = (type: string, content: Record<string, any>, roomId: RoomId = requireRoom()) =>
  getTimeline(roomId).sendEvent(type, content);

export const redactRoomEvent = (eventId: EventId, roomId: RoomId) =>
  getTimeline(roomId).redact(eventId);

export const fetchRelations = (eventId: EventId, relType = "m.reference", roomId: RoomId = requireRoom()) =>
  getTimeline(roomId).fetchRelations(eventId, relType);

export const sendReaction = (eventId: EventId, key: string, roomId: RoomId = requireRoom(), shortcode?: string) =>
  getTimeline(roomId).sendEvent("m.reaction", {
    "m.relates_to": { rel_type: "m.annotation", event_id: eventId, key },
    ...(shortcode ? { shortcode, "com.beeper.reaction.shortcode": shortcode } : {}),
  });

export const sendTyping = (roomId: RoomId, typing: boolean) =>
  getTimeline(roomId).sendTyping(typing).catch(() => undefined);

export const discardMessage = (txnId: string) =>
  getTimeline(requireRoom()).discard(txnId);

if (import.meta.hot) import.meta.hot.dispose(() => stopMatrix());

export const exportRoomKeys = async () => {
  const machine = await cryptoHandle?.getMachine();
  return machine ? ((await machine.exportRoomKeys(() => true)) as string) : null;
};

if (import.meta.env.DEV) {
  (window as unknown as { skyeExportKeys: () => Promise<number> }).skyeExportKeys = async () => {
    const json = await exportRoomKeys();
    if (!json) throw new Error("crypto not ready");
    const count = JSON.parse(json).length;
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(new Blob([json], { type: "application/json" })),
      download: "skye-keys.json",
    });
    a.click();
    return count;
  };
}

export const importRoomKeys = async (json: string) => {
  const machine = await cryptoHandle?.getMachine();
  if (!machine) throw new Error("crypto not ready");
  const result = await machine.importExportedRoomKeys(json, () => undefined);
  retryDecryption(Object.keys(get(rooms)) as RoomId[]);
  return { imported: result.importedCount, total: result.totalCount, backedUp: await machine.isBackupEnabled() };
};

if (import.meta.env.DEV) {
  (window as unknown as { skyeImportKeys: () => Promise<unknown> }).skyeImportKeys = () =>
    new Promise((resolve, reject) => {
      const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json" });
      input.style.cssText = "position:fixed;top:16px;left:16px;z-index:99999;padding:12px;background:#fff;color:#000";
      input.onchange = () => {
        input.remove();
        input.files?.[0]?.text().then(importRoomKeys).then(resolve, reject);
      };
      document.body.append(input);
    });
}
