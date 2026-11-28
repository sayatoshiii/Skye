import { CALL_ROOM_TYPES, KEYS_TYPE, RTC_MEMBER_TYPE } from "../matrix/utilities/rtc";
import { CALL_MEMBER } from "../matrix/utilities/content";
import type { PowerLevels } from "../matrix/types";
import { CALENDAR_TYPES } from "../misc/calendar";

export const GALLERY_TYPES = ["chat.skye.gallery", "chat.commet.photo_album"];
export const FORUM_TYPES = ["chat.skye.forum"];
export const LIBRARY_TYPES = ["chat.skye.library"];
export const VIEW_EVENT = "chat.skye.view";

export type RoomView = "chat" | "gallery" | "forum" | "library" | "calendar";

const VIEW_TYPES: [RoomView, string[]][] = [
  ["gallery", GALLERY_TYPES],
  ["forum", FORUM_TYPES],
  ["library", LIBRARY_TYPES],
  ["calendar", CALENDAR_TYPES],
];

export const gifsOf = (room: { state: Record<string, Record<string, { content?: Record<string, unknown> }>> } | undefined) => room?.state[VIEW_EVENT]?.[""]?.content?.gifs !== false;

export const viewOf = (room: { roomType?: string; state: Record<string, Record<string, { content?: Record<string, unknown> }>> } | undefined): RoomView =>
  (room?.state[VIEW_EVENT]?.[""]?.content?.view as RoomView | undefined) ?? VIEW_TYPES.find(([, types]) => types.includes(room?.roomType ?? ""))?.[0] ?? "chat";

export type RoomAccess = "send" | "react" | "invite" | "call";

export type RoomPreset = { id: string; deny: RoomAccess[] };

export type RoomKind = {
  id: string;
  type?: string;
  ready: boolean;
  access: RoomAccess[];
  presets: RoomPreset[];
};

export const MODERATOR = 50;

const MESSAGING: RoomAccess[] = ["send", "react", "invite"];

export const ROOM_KINDS: RoomKind[] = [
  {
    id: "text",
    ready: true,
    access: MESSAGING,
    presets: [
      { id: "general", deny: [] },
      { id: "announcements", deny: ["send"] },
      { id: "readonly", deny: ["send", "react"] },
    ],
  },
  {
    id: "voice",
    type: CALL_ROOM_TYPES[0],
    ready: true,
    access: ["call", ...MESSAGING],
    presets: [
      { id: "open", deny: [] },
      { id: "listen", deny: ["send"] },
    ],
  },
  {
    id: "gallery",
    type: GALLERY_TYPES[0],
    ready: true,
    access: MESSAGING,
    presets: [
      { id: "shared", deny: [] },
      { id: "showcase", deny: ["send"] },
    ],
  },
  {
    id: "forum",
    type: FORUM_TYPES[0],
    ready: true,
    access: MESSAGING,
    presets: [
      { id: "discussion", deny: [] },
      { id: "showcase", deny: ["send"] },
    ],
  },
  {
    id: "library",
    type: LIBRARY_TYPES[0],
    ready: true,
    access: MESSAGING,
    presets: [
      { id: "shared", deny: [] },
      { id: "showcase", deny: ["send"] },
    ],
  },
  {
    id: "calendar",
    type: CALENDAR_TYPES[0],
    ready: true,
    access: MESSAGING,
    presets: [
      { id: "community", deny: [] },
      { id: "organised", deny: ["send"] },
    ],
  },
  { id: "wiki", type: "chat.skye.wiki", ready: false, access: MESSAGING, presets: [] },
  { id: "board", type: "chat.skye.board", ready: false, access: MESSAGING, presets: [] },
];

export const ROOM_KINDS_FOLDED = 5;

export const kindOfType = (type: string | undefined) =>
  ROOM_KINDS.find((kind) => (kind.type ? kind.type === type || (kind.id === "voice" && CALL_ROOM_TYPES.includes(type ?? "")) || (kind.id === "gallery" && GALLERY_TYPES.includes(type ?? "")) || (kind.id === "calendar" && CALENDAR_TYPES.includes(type ?? "")) : !type)) ?? ROOM_KINDS[0];

export const accessOf = (kind: RoomKind, preset: RoomPreset) =>
  Object.fromEntries(kind.access.map((key) => [key, !preset.deny.includes(key)])) as Record<RoomAccess, boolean>;

export const presetOf = (kind: RoomKind, access: Record<RoomAccess, boolean>) =>
  kind.presets.find((preset) => kind.access.every((key) => !preset.deny.includes(key) === access[key]));

const level = (allowed: boolean) => (allowed ? 0 : MODERATOR);

const PROTECTED: Record<string, number> = {
  "m.room.name": MODERATOR,
  "m.room.avatar": MODERATOR,
  "m.room.canonical_alias": MODERATOR,
  "m.room.power_levels": 100,
  "m.room.history_visibility": 100,
  "m.room.encryption": 100,
  "m.room.server_acl": 100,
  "m.room.tombstone": 100,
};

const CALL_EVENTS = [...CALL_MEMBER, RTC_MEMBER_TYPE, KEYS_TYPE];

export const powerOverrides = (access: Record<RoomAccess, boolean>): PowerLevels => ({
  events_default: level(access.send ?? true),
  invite: level(access.invite ?? true),
  events: {
    ...PROTECTED,
    "m.reaction": level(access.react ?? true),
    ...("call" in access ? Object.fromEntries(CALL_EVENTS.map((type) => [type, level(access.call)])) : {}),
  },
});
