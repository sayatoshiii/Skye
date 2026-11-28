<script lang="ts">
  import RollCount from "../ui/RollCount.svelte";
  import { haze } from "../../scripts/misc/haze";
  import { ignoredUsers } from "../../scripts/stores/ignored";
  import { copied, toastKey } from "../../scripts/stores/toast";
  import { tooltip } from "../../scripts/misc/tooltip";
  import EmojiText from "../ui/EmojiText.svelte";
  import LoadingDots from "../ui/LoadingDots.svelte";
  import { reducesMotion } from "../../scripts/settings/motion";
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { getOrphanRooms } from "../../scripts/matrix/rooms";
  import type { RoomSummary } from "../../scripts/matrix/types";
  import { toEntity } from "../../scripts/stores/entities";
  import { dismissNotificationPrompt, enableNotifications, formatCount, notificationPrompt } from "../../scripts/stores/unread";
  import { directMessages, markAsRead, rooms, session, spaces } from "../../scripts/stores/matrix";
  import { HOME, navigation, spaceGuard, openBrowse, openRoom, openRoomCreator, openRoomMenu, openSpaceMenu, openSwitcher, roomCreator, roomMenu } from "../../scripts/stores/navigation.svelte";
  import { canManageRooms } from "../../scripts/matrix/utilities/power";
  import CreateRoomDialog from "../app/CreateRoomDialog.svelte";
  import { roomActions } from "../../scripts/menus/room";
  import { spaceActions } from "../../scripts/menus/space";
  import { hiddenRooms } from "../../scripts/stores/hidden";
  import { joinRoom } from "../../scripts/matrix/utilities/hierarchy";
  import { addDirectRoom, leaveRoom } from "../../scripts/matrix/utilities/membership";
  import { MENU_ICONS, ROOM_ICONS, VIEW_ICONS } from "../../scripts/misc/icons";
  import { viewOf } from "../../scripts/settings/rooms";
  import { SETTINGS_ICONS } from "../settings/icons";
  import { longpress } from "../../scripts/misc/longpress";
  import { entityText, menu as entityMenu, openEntityMenu } from "../../scripts/misc/entitymenu.svelte";
  import type { RoomEntity } from "../../scripts/stores/entities";
  import MessageMenu, { type MenuItem } from "../app/MessageMenu.svelte";
  import Avatar from "../ui/Avatar.svelte";
  import RoomGlyph from "../ui/RoomGlyph.svelte";
  import { canOfferSync } from "../../scripts/matrix/utilities/rolesync";
  import { ask } from "../../scripts/menus/prompts.svelte";
  import PresenceDot from "../ui/PresenceDot.svelte";
  import { statusTextOf } from "../../scripts/stores/presence";
  import { callMembers, joinable, joinVoice, voice } from "../../scripts/stores/voice";
  import { placeCall } from "../../scripts/stores/calls";
  import VoiceMembers from "./VoiceMembers.svelte";
  import Skeleton from "../ui/Skeleton.svelte";
  import { synced } from "../../scripts/stores/matrix";
  import { untrack } from "svelte";
  import { flip } from "svelte/animate";
  import UnsavedBar from "../settings/UnsavedBar.svelte";
  import { sortable } from "../../scripts/misc/sortable";
  import { layoutOf, moveRoom, sameLayout, saveLayout, type Layout } from "../../scripts/matrix/utilities/arrange";

  let { onpick }: { onpick?: () => void } = $props();

  const COLLAPSE_STORAGE_KEY = "skye:collapsed";

  const loadCollapsed = (): Record<string, boolean> => {
    try {
      return JSON.parse(localStorage.getItem(COLLAPSE_STORAGE_KEY) ?? "{}");
    } catch {
      return {};
    }
  };

  let collapsed = $state(loadCollapsed());

  const toggle = (id: string) => {
    collapsed[id] = !collapsed[id];
    try {
      localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(collapsed));
    } catch {}
  };

  const setCollapsed = (ids: string[], value: boolean) => {
    ids.forEach((id) => (collapsed[id] = value));
    try {
      localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(collapsed));
    } catch {}
  };

  const categoryItems = (category: (typeof categories)[number]): MenuItem[] => {
    const ids = categories.filter((entry) => entry.collapsible).map((entry) => entry.id);
    const shut = !!collapsed[category.id];
    return [
      { id: "category-read", label: entityText("mark_category_read"), icon: MENU_ICONS.read, run: () => (category.rooms.forEach((room) => markAsRead(room.id)), toastKey("marked_read", { icon: "check", tone: "success" })) },
      ...(category.collapsible
        ? [
            { id: "category-toggle", label: entityText(shut ? "expand" : "collapse"), icon: shut ? MENU_ICONS.expand : MENU_ICONS.collapse, separated: true, run: () => toggle(category.id) },
            { id: "category-collapse-all", label: entityText("collapse_all"), icon: MENU_ICONS.collapse, run: () => setCollapsed(ids, true) },
            { id: "category-expand-all", label: entityText("expand_all"), icon: MENU_ICONS.expand, run: () => setCollapsed(ids, false) },
          ]
        : []),
    ];
  };

  const inviteItems = (invite: ReturnType<typeof inviteInfo>): MenuItem[] => [
    { id: "invite-accept", label: text("navigation", "invite_accept"), icon: MENU_ICONS.read, disabled: inviteBusy === invite.entity.id, run: () => respond(invite, true) },
    { id: "invite-decline", label: text("navigation", "invite_decline"), icon: MENU_ICONS.close, danger: true, disabled: inviteBusy === invite.entity.id, run: () => respond(invite, false) },
    { id: "invite-id", label: text("room_menu", "copy_id"), icon: MENU_ICONS.id, separated: true, run: () => copied(invite.entity.id, "id_copied", "id") },
  ];

  const text = (...path: string[]) =>
    getLocalisedText(undefined, ...path) as string;

  const listed = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`);
  const nameIn = (roomId: string, userId: string) => $rooms[roomId]?.members[userId]?.displayName || userId.slice(1).split(":")[0];
  const friendCalls = $derived(
    Object.entries($callMembers).reduce<Record<string, string>>((found, [roomId, members]) => (members.forEach((member) => (!found[member.userId] || $rooms[roomId]?.directUserId === member.userId) && (found[member.userId] = roomId)), found), {}),
  );
  const callLabel = (roomId: string, userId: string) => {
    const others = [...new Set(($callMembers[roomId] ?? []).map((member) => member.userId))].filter((id) => id !== userId);
    const room = $rooms[roomId]?.isDirect ? nameIn(roomId, userId) : $rooms[roomId]?.name ?? roomId;
    return others.length ? text("navigation", "in_voice_with").replace("{room}", room).replace("{names}", listed([nameIn(roomId, userId), ...others.map((id) => nameIn(roomId, id))])) : text("navigation", "in_voice_alone").replace("{room}", room);
  };
  let pressed = $state<string | null>(null);
  let joinedRoom = $state<string | null>(null);
  $effect(() => {
    if (pressed && !$voice) return void ((pressed = null), (joinedRoom = null));
    if (!pressed || $voice?.roomId !== pressed || $voice.status !== "connected") return;
    if (reducesMotion()) return void (pressed = null);
    joinedRoom = pressed;
    const timer = setTimeout(() => ((joinedRoom = null), (pressed = null)), 650);
    return () => clearTimeout(timer);
  });
  const joinCall = (roomId: string) => ((pressed = roomId), joinVoice(roomId));
  let faceWidths = $state<Record<string, number>>({});
  const faceTokens: Record<string, number> = {};
  const sized = (node: HTMLElement, id: string) => {
    const token = (faceTokens[id] = (faceTokens[id] ?? 0) + 1);
    const measure = () => token === faceTokens[id] && node.offsetWidth && (faceWidths[id] = node.offsetWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    requestAnimationFrame(measure);
    return { destroy: () => observer.disconnect() };
  };
  const joined = (node: HTMLElement) => {
    const space = node.offsetWidth + 4 + (parseFloat(getComputedStyle(node.parentElement!).columnGap) || 0);
    return {
    duration: reducesMotion() ? 0 : 620,
    css: (t: number) => {
      const u = 1 - t;
      const smooth = (v: number) => ((v = Math.min(1, Math.max(0, v))), v * v * (3 - 2 * v));
      const pop = Math.sin(smooth(u / 0.4) * Math.PI);
      const fade = 1 - smooth((u - 0.2) / 0.8);
      const close = smooth((u - 0.3) / 0.7);
      return `margin-right: ${4 - space * close}px; opacity: ${fade}; scale: ${1 + 0.1 * pop - 0.35 * (1 - fade)}; filter: blur(${(1 - fade) * 4}px); box-shadow: 0 0 ${10 * pop}px 0px color-mix(in oklab, currentColor ${45 * pop}%, transparent);`;
    },
    };
  };
  const callItems = (roomId: string): MenuItem[] => [{ id: "dm-voice-join", label: text("navigation", "in_voice_join"), icon: SETTINGS_ICONS.headphones, run: () => joinCall(roomId) }];

  let hidden: Record<string, string[]> = $state.raw({});

  $effect(() => hiddenRooms.subscribe((value) => (hidden = value)));

  const hiddenSet = $derived(new Set(hidden[navigation.spaceId] ?? []));

  const resolveRooms = (list: RoomSummary[]) =>
    list
      .filter((room) => room.membership === "join")
      .filter(
        (room) =>
          !hiddenSet.has(room.roomId) ||
          room.highlightCount > 0 ||
          room.roomId === navigation.roomId,
      )
      .map((room) => toEntity(room, $session?.userId));

  const tree = $derived($spaces.find(({ space }) => space.roomId === navigation.spaceId));

  const canArrange = $derived(!!tree && canManageRooms(tree.space, $session?.userId ?? ""));
  let baseline = $state<Layout | null>(null);
  let draft = $state<Layout | null>(null);
  let dragging = $state<string | null>(null);
  let savingLayout = $state(false);
  let before: Layout | null = null;
  let arrangeBar: UnsavedBar | undefined = $state();

  const dirty = $derived(!!baseline && !!draft && !sameLayout(baseline, draft));
  const clearArrange = () => ((baseline = null), (draft = null));

  const arrangeSpace = $derived(tree?.space.roomId);

  $effect(() => {
    arrangeSpace;
    untrack(clearArrange);
  });

  const sortOptions = $derived({
    enabled: canArrange,
    onstart: (id: string) => {
      if (!draft && tree) (baseline = layoutOf(tree, $rooms)), (draft = $state.snapshot(baseline));
      before = draft && $state.snapshot(draft);
      dragging = id;
    },
    onpreview: (id: string, group: string, index: number) => draft && (draft = moveRoom(draft, id, group, index)),
    onend: (committed: boolean) => (!committed && before && (draft = before), (before = null), (dragging = null), dirty || clearArrange()),
  });

  let settling = $state(0);

  $effect(() => {
    if (!settling || !tree || !draft) return;
    if (sameLayout(layoutOf(tree, $rooms), draft)) return void untrack(() => ((settling = 0), clearArrange()));
    const timer = setTimeout(() => ((settling = 0), clearArrange()), Math.max(0, 8000 - (Date.now() - settling)));
    return () => clearTimeout(timer);
  });

  const blankMenu = (event: MouseEvent) => {
    if (!tree || event.defaultPrevented || (event.target as Element).closest("button, a, input, .room-slot, [data-entity-menu]")) return;
    event.preventDefault();
    openEntityMenu(spaceActions(tree.space.roomId, { only: ["create", "subspace", "invite", "browse", "read"] }), event.clientX, event.clientY);
  };

  const holdArrange = () => (dirty ? (arrangeBar?.nudge(), true) : false);

  $effect(() => {
    if (!dirty) return;
    spaceGuard.blocks = holdArrange;
    return () => spaceGuard.blocks === holdArrange && (spaceGuard.blocks = null);
  });

  const onArrangeKey = (event: KeyboardEvent) => dirty && !dragging && event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[role=dialog], [role=menu]") && (event.preventDefault(), holdArrange());
  const commitArrange = () => {
    if (!$session || !baseline || !draft || savingLayout) return;
    savingLayout = true;
    saveLayout($session, $rooms, baseline, draft)
      .then(() => (toastKey("layout_saved", { icon: "check", tone: "success" }), (baseline = draft && $state.snapshot(draft)), (settling = Date.now())))
      .catch(() => toastKey("layout_failed", { icon: "leave", tone: "danger" }))
      .finally(() => (savingLayout = false));
  };

  const SYNC_DISMISSED = "skye.role-sync.dismissed";
  let syncDismissed = $state<string[]>(JSON.parse(localStorage.getItem(SYNC_DISMISSED) ?? "[]"));
  const syncSpaceRoom = $derived(tree && $rooms[tree.space.roomId]);
  const syncOffer = $derived(!!syncSpaceRoom && !syncDismissed.includes(syncSpaceRoom.roomId) && canOfferSync(syncSpaceRoom, $session?.userId ?? ""));
  const dismissSync = (spaceId: string) => ((syncDismissed = [...syncDismissed, spaceId]), localStorage.setItem(SYNC_DISMISSED, JSON.stringify(syncDismissed)));
  const acceptSync = () => syncSpaceRoom && ask("sync-roles", syncSpaceRoom.roomId);
  const space = $derived(tree && toEntity(tree.space, $session?.userId));

  const categories = $derived.by(() => {
    if (!tree) {
      const orphans = resolveRooms(getOrphanRooms($rooms));

      return [
        {
          id: HOME,
          name: text("navigation", "direct_messages"),
          rooms: resolveRooms($directMessages),
          collapsible: false,
          parent: undefined as string | undefined,
        },
        ...(orphans.length
          ? [
              {
                id: `${HOME}:rooms`,
                name: text("navigation", "rooms"),
                rooms: orphans,
                collapsible: true,
                parent: undefined as string | undefined,
              },
            ]
          : []),
      ];
    }

    const listed = (parent: string, fallback: RoomSummary[]) => (draft?.[parent] ? resolveRooms(draft[parent].map((id) => $rooms[id]).filter(Boolean)) : resolveRooms(fallback));

    return [
      ...(tree.rooms.length || dragging
        ? [
            {
              id: `${tree.space.roomId}:loose`,
              name: text("navigation", "uncategorised"),
              rooms: listed(tree.space.roomId, tree.rooms),
              collapsible: true,
              parent: tree.space.roomId,
            },
          ]
        : []),
      ...tree.categories.map((category) => ({
        id: category.space.roomId,
        name: toEntity(category.space, $session?.userId).name,
        rooms: listed(category.space.roomId, category.rooms),
        collapsible: true,
        parent: category.space.roomId,
      })),
    ];
  });

  const inviteInfo = (room: RoomSummary) => {
    const own = room.state["m.room.member"]?.[$session?.userId ?? ""];
    const inviter = own?.sender;
    const profile = inviter ? room.state["m.room.member"]?.[inviter]?.content : undefined;
    const direct = own?.content?.is_direct === true && !!inviter;
    const entity = toEntity(room, $session?.userId);
    return {
      entity,
      inviter,
      direct,
      name: direct ? ((profile?.displayname as string | undefined) ?? inviter!) : entity.name,
    };
  };

  const invites = $derived(
    tree ? [] : Object.values($rooms).filter((room) => room.membership === "invite").map(inviteInfo).filter((invite) => !$ignoredUsers.has(invite.inviter ?? "")),
  );
  let inviteBusy: string | null = $state(null);

  const respond = async (invite: ReturnType<typeof inviteInfo>, accept: boolean) => {
    if (!$session || inviteBusy) return;
    const id = invite.entity.id;
    inviteBusy = id;
    try {
      if (accept) {
        await joinRoom($session, id, []);
        if (invite.direct && invite.inviter) await addDirectRoom($session, invite.inviter, id).catch(() => undefined);
        openRoom(HOME, id);
        onpick?.();
      } else await leaveRoom($session, id);
    } catch {
      toastKey(accept ? "join_failed" : "decline_failed", { icon: "leave", tone: "danger" });
    } finally {
      inviteBusy = null;
    }
  };

  const empty = $derived(invites.length === 0 && categories.every((category) => category.rooms.length === 0));

  const browse = () => {
    openBrowse(navigation.spaceId);
    onpick?.();
  };

  const menu = $derived.by(() => {
    const request = roomMenu.request;
    const summary = request && $rooms[request.roomId];
    return request && summary ? { room: toEntity(summary, $session?.userId), x: request.x, y: request.y } : null;
  });
  const openMenu = (room: RoomEntity, x: number, y: number) => openRoomMenu(room.id, x, y);


  const pick = (roomId: string) => {
    openRoom(navigation.spaceId, roomId);
    onpick?.();
  };
  const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";
</script>

<svelte:window onkeydown={onArrangeKey} />

<section class="channels col min-0">
  <header class="header row-nw align-centre hairline-b">
    {#if tree}
      {@const spaceId = tree.space.roomId}
      <button
        type="button"
        class="title-button ghost row-nw align-centre gap-sm flex-max min-0"
        aria-haspopup="menu"
        onclick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          openSpaceMenu(spaceId, rect.left + 8, rect.bottom + 4, rect.width - 16);
        }}
        oncontextmenu={(event) => {
          event.preventDefault();
          openSpaceMenu(spaceId, event.clientX, event.clientY);
        }}
      >
        <h1 class="title bold md truncate flex-max">{space?.name}</h1>
        <svg class="title-chevron" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" /></svg>
      </button>
    {:else}
      <h1 class="sr-only">{text("navigation", "home")}</h1>
      <button type="button" class="finder ghost row-nw align-centre gap-sm sm flex-max min-0" onclick={openSwitcher}>
        <span class="truncate flex-max">{text("switcher", "find")}</span>
        <kbd class="xs">{SHORTCUT}</kbd>
      </button>
    {/if}
  </header>

  <div class="list col flex-max min-0" use:sortable={sortOptions} oncontextmenu={blankMenu}>
    {#if $notificationPrompt}
      <div class="notify-banner col gap-xs" role="region" aria-label={text("notifications", "prompt")}>
        <p class="sm bold">{text("notifications", "prompt")}</p>
        <p class="xs muted">{text("notifications", "prompt_body")}</p>
        <div class="notify-actions row-nw gap-sm">
          <button type="button" class="notify-enable press xs bold" onclick={enableNotifications}>{text("notifications", "enable")}</button>
          <button type="button" class="notify-later ghost press xs" onclick={dismissNotificationPrompt}>{text("notifications", "later")}</button>
        </div>
      </div>
    {/if}
    {#if syncOffer}
      <div class="notify-banner col gap-xs">
        <p class="sm bold">{text("room_settings", "sync", "offer_title")}</p>
        <p class="xs muted">{text("room_settings", "sync", "offer_short")}</p>
        <div class="notify-actions row-nw gap-sm">
          <button type="button" class="notify-enable press xs bold" onclick={acceptSync}>{text("room_settings", "sync", "enable")}</button>
          <button type="button" class="notify-later ghost press xs" onclick={() => syncSpaceRoom && dismissSync(syncSpaceRoom.roomId)}>{text("notifications", "later")}</button>
        </div>
      </div>
    {/if}
    {#if tree}
      <button
        class="room browse item ghost press row-nw align-centre gap-sm md"
        aria-current={navigation.browsing ? "page" : undefined}
        onclick={browse}
      >
        <svg class="browse-icon faint" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M4 6h10M4 12h7M4 18h10" />
          <circle cx="17" cy="13" r="3.2" fill="none" stroke="currentColor" stroke-width="2" />
          <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="m19.4 15.4 2 2" />
        </svg>
        <span class="truncate flex-max">{text("navigation", "browse")}</span>
      </button>
    {/if}
    {#if invites.length}
      <div class="category col">
        <h2 class="category-toggle category-label truncate">{text("navigation", "invites")}</h2>
        <ul class="col">
          {#each invites as invite (invite.entity.id)}
            <li class="notify-banner col gap-xs" use:entityMenu={() => inviteItems(invite)}>
              <p class="sm bold truncate"><EmojiText text={invite.name} /></p>
              <div class="notify-actions row-nw gap-sm">
                <button type="button" class="notify-enable press xs bold" disabled={inviteBusy === invite.entity.id} onclick={() => respond(invite, true)}>{text("navigation", "invite_accept")}</button>
                <button type="button" class="notify-later ghost press xs" disabled={inviteBusy === invite.entity.id} onclick={() => respond(invite, false)}>{text("navigation", "invite_decline")}</button>
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    {#if !$synced && empty}
      <Skeleton kind="rooms" count={10} />
    {:else if empty}
      <p class="empty sm faint">{text("navigation", tree ? "empty_space" : "empty_home")}</p>
    {/if}
    {#each categories as category (category.id)}
      {#if category.rooms.length || (dragging && category.parent)}
      {@const collapsible = category.collapsible}
      {@const isCollapsed = collapsible && collapsed[category.id] && !dragging}
      {@const target = category.parent ?? ""}
      <div class="category col">
        {#if !collapsible}
          <h2 class="category-toggle category-label truncate" use:entityMenu={() => categoryItems(category)}>{category.name}</h2>
        {:else}
        <button
          class="category-toggle ghost press row-nw align-centre gap-xs"
          aria-expanded={!isCollapsed}
          onclick={() => toggle(category.id)}
          use:entityMenu={() => categoryItems(category)}
        >
          <svg class="chevron" class:collapsed={isCollapsed} viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
            <path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" />
          </svg>
          <span class="truncate">{category.name}</span>
        </button>
        {/if}
        {#if category.parent && canManageRooms($rooms[category.parent], $session?.userId ?? "")}
          {@const parent = category.parent}
          <button type="button" class="category-add ghost press" aria-label={text("create_room", "add").replace("{name}", category.name)} use:tooltip={text("create_room", "title")} onclick={() => openRoomCreator(parent)}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d={SETTINGS_ICONS.add} /></svg>
          </button>
        {/if}

        <div class="rooms" class:collapsed={isCollapsed} class:arranging={!!dragging}>
          <ul class="col" data-sort-list={canArrange && category.parent ? target : undefined}>
            {#each category.rooms as room (room.id)}
              {@const active = navigation.roomId === room.id}
              {@const lit = room.hasUnread && !room.quiet}
              {@const count = room.isDirect && !room.quiet ? Math.max(room.unread, room.mentions) : room.mentions}
              {@const hidden = isCollapsed && !active && !lit && !room.mentions}
                <li class="room-slot" class:hidden inert={hidden} class:dragged={dragging === room.id} data-sort-id={canArrange && category.parent ? room.id : undefined} animate:flip={{ duration: reducesMotion() ? 0 : 320, easing: (t) => 1 - Math.pow(1 - t, 4) }}>
                  <span class="unread-pill" class:lit={lit && !active} aria-hidden="true"></span>
                  <div class="room-inner">
                  <button
                    class="room item ghost press row-nw align-centre gap-sm md"
                    class:direct={room.isDirect}
                    class:unread={lit || room.mentions > 0}
                    class:silenced={room.muted && !room.mentions}
                    aria-current={active ? "page" : undefined}
                    onclick={() => pick(room.id)}
                    ondblclick={() => ($callMembers[room.id]?.length || $joinable.has(room.id)) && $voice?.roomId !== room.id && (room.isDirect ? placeCall(room.id) : joinVoice(room.id))}
                    oncontextmenu={(event) => {
                      event.preventDefault();
                      openMenu(room, event.clientX, event.clientY);
                    }}
                    use:longpress={(x, y) => openMenu(room, x, y)}
                  >
                    {#if room.isDirect}
                      {@const status = $statusTextOf(room.directUserId)}
                      {@const shown = room.name.startsWith("@") ? room.name.slice(1).split(":")[0] : room.name}
                      <PresenceDot userId={room.directUserId} size={32}>
                        <Avatar name={shown} url={room.avatar} size="32px" radius="50%" />
                      </PresenceDot>
                      <span class="dm-text col flex-max min-0" use:tooltip={room.directUserId}>
                        <span class="dm-name truncate"><EmojiText text={shown} /></span>
                        {#if status}
                          <span class="dm-status xs muted truncate"><EmojiText text={status} /></span>
                        {/if}
                      </span>
                      {@const call = room.directUserId ? friendCalls[room.directUserId] : undefined}
                      {@const joining = !!call && $voice?.roomId === call}
                      {@const phase = !joining ? "idle" : $voice?.status === "connecting" ? "connecting" : joinedRoom === call ? "joined" : "gone"}
                      {@const face = phase === "gone" ? "joined" : phase}
                      {#if call && phase !== "gone" && !(joining && reducesMotion())}
                        <span
                          class="dm-voice row-nw align-centre gap-xs xs bold"
                          class:joining={phase === "connecting"}
                          out:joined
                          role="button"
                          tabindex="0"
                          aria-label={`${callLabel(call, room.directUserId!)}. ${text("navigation", "in_voice_join")}`}
                          use:tooltip={callLabel(call, room.directUserId!)}
                          use:entityMenu={() => callItems(call)}
                          onclick={(event) => (event.stopPropagation(), phase === "idle" && joinCall(call))}
                          ondblclick={(event) => event.stopPropagation()}
                          onkeydown={(event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), event.stopPropagation(), phase === "idle" && joinCall(call))}
                        >
                          <span class="dm-voice-body" style:width={faceWidths[call] ? `${faceWidths[call]}px` : null}>
                            {#key face}
                              <span class="dm-voice-face row-nw align-centre gap-xs" use:sized={call} transition:haze={{ blur: 3, scale: 0.4, y: 4, duration: 360, easing: (t) => t }}>
                                {#if face === "connecting"}
                                  <LoadingDots label={text("navigation", "in_voice_joining")} />
                                {:else}
                                  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d={face === "joined" ? SETTINGS_ICONS.mic : SETTINGS_ICONS.headphones} /></svg>
                                  <span>{text("navigation", face === "joined" ? "in_voice_joined" : "in_voice")}</span>
                                {/if}
                              </span>
                            {/key}
                          </span>
                        </span>
                      {/if}
                    {:else if $joinable.has(room.id) || $callMembers[room.id]?.length}
                      <RoomGlyph name={room.name} avatar={room.avatar} icon={SETTINGS_ICONS.speaker} live={$voice?.roomId === room.id} />
                      <span class="truncate flex-max"><EmojiText text={room.name} /></span>
                    {:else}
                      <RoomGlyph name={room.name} avatar={room.avatar} icon={VIEW_ICONS[viewOf($rooms[room.id])]} />
                      <span class="truncate flex-max"><EmojiText text={room.name} /></span>
                    {/if}
                    <svg class="mute-icon faint" class:shown={room.muted} viewBox="0 0 24 24" width="14" height="14" aria-label={text("room_menu", "muted")} aria-hidden={!room.muted}><path fill="currentColor" d={MENU_ICONS.mute} /></svg>
                    {#if count > 0 && (!room.quiet || room.mentions)}
                      <span class="count-badge xs bold" aria-label={text("navigation", "unread_count").replace("{count}", String(count))}><RollCount value={count} text={formatCount(count)} /></span>
                    {/if}
                  </button>
                  </div>
                  <VoiceMembers roomId={room.id} />
                </li>
            {/each}
          </ul>
        </div>
      </div>
      {/if}
    {/each}
  </div>
  {#if canArrange}
    <UnsavedBar bind:this={arrangeBar} open={dirty} floating busy={savingLayout} message={text("arrange", "unsaved")} resetLabel={text("arrange", "reset")} saveLabel={text("arrange", "save")} onreset={clearArrange} onsave={commitArrange} />
  {/if}
</section>

{#if menu}
  <MessageMenu items={roomActions(menu.room.id)} x={menu.x} y={menu.y} label={text("room_menu", "actions")} onclose={() => (roomMenu.request = null)} />
{/if}

{#if roomCreator.parentId}
  {#key roomCreator.parentId}
    <CreateRoomDialog parentId={roomCreator.parentId} onclose={() => (roomCreator.parentId = null)} />
  {/key}
{/if}

<style>
  .channels {
    position: relative;
  }

  .rooms.arranging ul {
    min-height: 36px;
    border-radius: var(--azure-radius-md);
    transition: background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .rooms.arranging ul:empty {
    background-color: color-mix(in oklab, var(--colours-surface) 70%, transparent);
    box-shadow: inset 0 0 0 1px var(--colours-outline-hairline);
  }

  .room-slot[data-sort-id] {
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  .room-slot.dragged {
    visibility: hidden;
  }

  .finder {
    height: 30px;
    padding: 0 6px 0 10px;
    border-radius: 9px;
    background-color: var(--colours-background);
    box-shadow: inset 0 0 0 1px transparent;
    color: var(--colours-text-faint);
    text-align: left;
    transition:
      color 260ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 260ms cubic-bezier(0.32, 0.72, 0, 1),
      box-shadow 260ms cubic-bezier(0.32, 0.72, 0, 1),
      scale 420ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }

  .finder:hover {
    color: var(--colours-text-muted);
    background-color: color-mix(in oklab, var(--colours-background) 70%, var(--colours-surface-hover));
    box-shadow: inset 0 0 0 1px var(--colours-outline-hairline);
  }

  .finder:active {
    scale: var(--press, 0.97);
    transition-duration: 120ms;
  }

  .finder:hover kbd {
    color: var(--colours-text-strong);
    background-color: color-mix(in oklab, var(--colours-surface-hover) 70%, var(--colours-text-faint));
  }

  .finder kbd {
    flex: none;
    transition:
      color 260ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 260ms cubic-bezier(0.32, 0.72, 0, 1);
    padding: 1px 6px;
    border-radius: 4px;
    font-family: inherit;
    background-color: var(--colours-surface-hover);
    color: var(--colours-text-muted);
  }

  .channels {
    height: 100%;
    background-color: var(--colours-foreground);
    border-right: 1px solid var(--colours-outline-hairline);
  }

  .header {
    height: 52px;
    flex: none;
    padding: 0 var(--azure-spacing-lg);
  }

  .title {
    margin: 0;
    color: var(--colours-text-strong);
    text-align: left;
  }

  .title-button {
    align-self: stretch;
    margin: 0 calc(var(--azure-spacing-lg) * -1);
    padding: 0 var(--azure-spacing-lg);
    border-radius: 0;
  }

  .title-button:hover {
    background-color: var(--colours-surface-hover);
  }

  .title-button > * {
    transition: transform var(--azure-duration-fast) var(--azure-ease-out);
  }

  .title-button:active > * {
    transform: scale(0.95);
  }

  .title-button:active {
    background-color: var(--colours-surface-active);
  }

  .title-chevron {
    flex: none;
    color: var(--colours-text-muted);
  }

  .list {
    padding: var(--azure-spacing-md) var(--azure-spacing-sm);
    gap: var(--azure-spacing-lg);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .category-toggle {
    width: 100%;
    padding: var(--azure-spacing-xs) var(--azure-spacing-sm);
    font-size: var(--text-xs);
    font-weight: 700;
    line-height: 1.2;
    text-transform: uppercase;
    letter-spacing: 0.02em;
    color: var(--colours-text-faint);
    transition: color var(--azure-duration-fast) var(--azure-ease-out);
  }

  .category {
    position: relative;
  }

  .category-add {
    position: absolute;
    top: -2px;
    right: var(--azure-spacing-xs);
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: var(--azure-radius-sm);
    color: var(--colours-text-muted);
    opacity: 0;
    transition:
      opacity var(--azure-duration-fast) var(--azure-ease-out),
      color var(--azure-duration-fast) var(--azure-ease-out),
      background-color var(--azure-duration-fast) var(--azure-ease-out);
  }

  .category:hover .category-add,
  .category-add:focus-visible {
    opacity: 1;
  }

  .category:has(.category-add) .category-toggle {
    padding-right: 30px;
  }

  .category-add:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  @media (hover: none) {
    .category-add {
      opacity: 1;
    }
  }

  .category-label {
    margin: 0;
    padding-left: var(--azure-spacing-md);
  }

  .category-toggle:not(.category-label):hover {
    color: var(--colours-text);
  }

  .chevron {
    flex: none;
    transition: transform var(--azure-duration-md) var(--azure-ease-spring);
  }

  .chevron.collapsed {
    transform: rotate(-90deg);
  }

  ul {
    list-style: none;
    margin: var(--azure-spacing-xs) 0 0;
    padding: 0;
  }

  .room {
    width: 100%;
    min-height: 34px;
    padding: var(--azure-spacing-xs) var(--azure-spacing-md);
    text-align: left;
  }

  .room.direct {
    min-height: 48px;
    padding: 6px 10px;
    gap: 12px;
    border-radius: 8px;
  }

  .room.direct[aria-current="page"] {
    color: var(--colours-text-strong);
  }

  .dm-name {
    font-size: 14px;
    font-weight: 500;
    line-height: 18px;
  }

  .room.unread .dm-name,
  .room.direct[aria-current="page"] .dm-name {
    color: var(--colours-text-strong);
  }

  .dm-voice {
    flex-shrink: 0;
    padding: 4px 8px;
    border-radius: 999px;
    white-space: nowrap;
    margin-right: 4px;
    transform-origin: right center;
    color: var(--colours-success, #3ba55d);
    background: color-mix(in oklab, currentColor 14%, transparent);
    animation: dm-voice-in 420ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
    transition:
      background-color 260ms cubic-bezier(0.32, 0.72, 0, 1),
      scale 420ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }

  .dm-voice-body {
    display: grid;
    place-items: center;
    grid-template-columns: minmax(0, 1fr);
    transition: width 420ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .dm-voice-face {
    grid-area: 1 / 1;
    justify-self: unsafe center;
    width: max-content;
    white-space: nowrap;
    min-height: 14px;
  }

  .dm-voice-face :global(.dots span) {
    background-color: currentColor;
  }

  .dm-voice.joining {
    animation: dm-voice-joining 1100ms ease-in-out infinite;
  }

  @keyframes dm-voice-joining {
    50% {
      background: color-mix(in oklab, currentColor 28%, transparent);
    }
  }

  .dm-voice:hover {
    background: color-mix(in oklab, currentColor 24%, transparent);
  }

  .dm-voice:active {
    scale: 0.94;
  }

  @keyframes dm-voice-in {
    from {
      opacity: 0;
      scale: 0.7;
    }
  }

  .dm-text {
    gap: 1px;
  }

  .dm-status {
    font-size: 11px;
    line-height: 14px;
    color: var(--colours-text-muted);
  }

  .room-slot:has(.direct) .room-inner {
    padding-block: 1px;
  }

  .room.unread {
    color: var(--colours-text-strong);
    font-weight: 600;
  }

  .room-slot {
    display: grid;
    grid-template-rows: 1fr;
    opacity: 1;
    transition:
      grid-template-rows var(--azure-duration-md) var(--azure-ease-out),
      opacity var(--azure-duration-fast) var(--azure-ease-out);
  }

  .room-slot.hidden .room-inner {
    padding-block: 0;
  }

  .room-slot.hidden {
    grid-template-rows: 0fr;
    opacity: 0;
  }

  .room-inner {
    min-height: 0;
    overflow: hidden;
    padding-block: 3px;
    transition: padding-block var(--azure-duration-md) var(--azure-ease-out);
  }

  .notify-banner {
    margin: 0 0 var(--azure-spacing-sm);
    padding: var(--azure-spacing-md);
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-accent-faint);
    border: 1px solid var(--colours-outline-hairline);
  }

  .notify-banner p {
    margin: 0;
  }

  .notify-banner .xs {
    line-height: 1.45;
  }

  .notify-actions {
    margin-top: var(--azure-spacing-sm);
  }

  .notify-enable,
  .notify-later {
    padding: 6px 14px;
    border-radius: var(--azure-radius-md);
  }

  .notify-enable {
    border: 0;
    color: var(--colours-on-accent);
    background-color: var(--colours-accent);
  }

  .empty {
    margin: 0;
    padding: var(--azure-spacing-sm) var(--azure-spacing-md);
  }

  .browse {
    margin-bottom: var(--azure-spacing-xs);
  }

  .mute-icon {
    flex-shrink: 0;
    width: 0;
    opacity: 0;
    transform: scale(0.6);
    transition: width var(--azure-duration-slow) cubic-bezier(0.32, 0.72, 0, 1), opacity var(--azure-duration-slow) cubic-bezier(0.32, 0.72, 0, 1), transform var(--azure-duration-slow) cubic-bezier(0.32, 0.72, 0, 1);
  }

  .mute-icon.shown {
    width: 14px;
    opacity: 1;
    transform: scale(1);
  }

  .browse-icon {
    width: 16px;
    flex: none;
  }

  .count-badge {
    flex: none;
    min-width: 18px;
    padding: 1px 6px;
    border-radius: var(--azure-radius-pill);
    text-align: center;
    color: white;
    background-color: var(--colours-danger);
    animation: badge-pop var(--azure-duration-md) var(--azure-ease-spring);
  }

  @keyframes badge-pop {
    from {
      transform: scale(0.4);
      opacity: 0;
    }
  }

  .room-slot {
    position: relative;
  }

  .unread-pill {
    position: absolute;
    left: calc(-1 * var(--azure-spacing-sm));
    top: 50%;
    width: 4px;
    height: 8px;
    border-radius: 0 var(--azure-radius-pill) var(--azure-radius-pill) 0;
    background-color: var(--colours-text-strong);
    transform: translate(-100%, -50%);
    transition: transform var(--azure-duration-md) var(--azure-ease-spring);
    pointer-events: none;
  }

  .unread-pill.lit {
    transform: translate(0, -50%);
  }

  .room.silenced {
    opacity: 0.5;
  }

  .room.silenced.unread {
    font-weight: inherit;
  }

  @media (max-width: 767px) {
    .room {
      min-height: var(--azure-touch);
    }
  }
</style>
