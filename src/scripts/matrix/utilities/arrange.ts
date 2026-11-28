import type { RoomId, RoomSummary, Session, SpaceTree } from "../types";
import { sendState } from "./state";

export type Layout = Record<string, string[]>;

const CHILD = "m.space.child";
const PARENT = "m.space.parent";

const serverOf = (id: string) => id.split(":").slice(1).join(":");

const directRooms = (space: RoomSummary, rooms: Record<string, RoomSummary>) => space.children.filter((id) => rooms[id] && !rooms[id].isSpace);

export const layoutOf = (tree: SpaceTree, rooms: Record<string, RoomSummary>): Layout =>
  Object.fromEntries([tree.space, ...tree.categories.map((category) => category.space)].map((space) => [space.roomId, directRooms(space, rooms)]));

export const moveRoom = (layout: Layout, roomId: string, target: string, index: number): Layout => {
  const stripped = Object.fromEntries(Object.entries(layout).map(([parent, ids]) => [parent, ids.filter((id) => id !== roomId)]));
  const list = stripped[target] ?? [];
  const at = Math.max(0, Math.min(index, list.length));
  return { ...stripped, [target]: [...list.slice(0, at), roomId, ...list.slice(at)] };
};

export const sameLayout = (a: Layout, b: Layout) => Object.keys({ ...a, ...b }).every((key) => (a[key] ?? []).join() === (b[key] ?? []).join());

const orderKey = (index: number) => String((index + 1) * 10).padStart(6, "0");

export const saveLayout = async (session: Session, rooms: Record<string, RoomSummary>, before: Layout, after: Layout) => {
  const home = Object.fromEntries(Object.entries(before).flatMap(([parent, ids]) => ids.map((id) => [id, parent])));
  const fallback = [serverOf(session.userId)];

  for (const [parent, ids] of Object.entries(after)) {
    for (const [index, id] of ids.entries()) {
      const current = rooms[parent]?.state[CHILD]?.[id]?.content;
      const moved = home[id] !== parent;
      const order = orderKey(index);
      if (!moved && current?.order === order) continue;
      const via = (current?.via as string[] | undefined) ?? (rooms[home[id]]?.state[CHILD]?.[id]?.content?.via as string[] | undefined) ?? fallback;
      await sendState(session, parent as RoomId, CHILD, { ...current, via, order }, id);
      if (!moved) continue;
      await sendState(session, home[id] as RoomId, CHILD, {}, id);
      await sendState(session, id as RoomId, PARENT, { via: [serverOf(parent)].filter(Boolean), canonical: true }, parent).catch(() => undefined);
      await sendState(session, id as RoomId, PARENT, {}, home[id]).catch(() => undefined);
    }
  }
};
