import { writable } from "svelte/store";
import { sessionRequest } from "../session";
import type { RoomSummary, Session } from "../types";
import { levelOf } from "./power";

export type DirectoryUser = { userId: string; name: string; avatar?: string };

export const inviting = writable<string | null>(null);

export const MXID = /^@[^:\s]+:[^\s]+$/;

export const canInvite = (room: RoomSummary | null | undefined, userId: string | undefined) => !!room && !!userId && levelOf(room, userId) >= (room.powerLevels?.invite ?? 0);

export const searchUsers = (session: Session, term: string, signal?: AbortSignal) =>
  sessionRequest<{ results: { user_id: string; display_name?: string; avatar_url?: string }[] }>(session, {
    endpoint: "user_directory/search",
    method: "POST",
    body: { search_term: term, limit: 12 },
    signal,
  }).then(({ results }) => results.map((user): DirectoryUser => ({ userId: user.user_id, name: user.display_name || user.user_id, avatar: user.avatar_url })));

export const inviteUser = (session: Session, roomId: string, userId: string) =>
  sessionRequest(session, { endpoint: `rooms/${encodeURIComponent(roomId)}/invite`, method: "POST", body: { user_id: userId } });
