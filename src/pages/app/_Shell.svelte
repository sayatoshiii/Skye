<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import BrowseChannels from "../../components/app/BrowseChannels.svelte";
  import RoomPrompts from "../../components/app/RoomPrompts.svelte";
  import InviteDialog from "../../components/app/InviteDialog.svelte";
  import { inviting } from "../../scripts/matrix/utilities/invite";
  import { rooms as roomStore } from "../../scripts/stores/matrix";
  import RoomSettings from "../../components/app/RoomSettings.svelte";
  import Chat from "../../components/app/Chat.svelte";
  import IncomingCall from "../../components/app/IncomingCall.svelte";
  import MiniPlayer from "../../components/app/MiniPlayer.svelte";
  import QuickSwitcher from "../../components/app/QuickSwitcher.svelte";
  import VoicePanel from "../../components/navigation/VoicePanel.svelte";
  import Lightbox from "../../components/app/media/Lightbox.svelte";
  import RestoreHistory from "../../components/app/RestoreHistory.svelte";
  import ChannelList from "../../components/navigation/ChannelList.svelte";
  import MemberList from "../../components/navigation/MemberList.svelte";
  import UserProfile from "../../components/navigation/UserProfile.svelte";
  import MiniProfile from "../../components/profile/MiniProfile.svelte";
  import FullProfile from "../../components/profile/FullProfile.svelte";
  import SpaceRail from "../../components/navigation/SpaceRail.svelte";
  import { openFullProfile } from "../../scripts/stores/profile";
  import { ROUTES } from "../../scripts/settings/config";
  import { currentRoom, joinedMembers, selectRoom, sessionExpired, startMatrix, synced } from "../../scripts/stores/matrix";
  import {
    navigation,
    roomSettings,
    syncFromLocation,
    type Pane,
  } from "../../scripts/stores/navigation.svelte";

  let { footer }: { footer?: Snippet } = $props();

  const MOBILE_QUERY = "(max-width: 767px)";
  const AXIS_LOCK = 10;
  const COMMIT_RATIO = 0.35;
  const COMMIT_VELOCITY = 0.4;
  const EDGE_GUARD = 20;

  const panes: Pane[] = ["channels", "chat", "members"];

  let mobile = $state(false);
  let membersOpen = $state(true);
  let width = $state(0);
  let offset = $state(0);
  let dragging = $state(false);

  let start = { x: 0, y: 0, t: 0 };
  let axis: "x" | "y" | undefined;
  let pointerId: number | undefined;
  let routed = $state(false);
  let room: import("../../scripts/matrix/types").RoomSummary | null = $state.raw(null);

  $effect(() => currentRoom.subscribe((value) => (room = value)));

  const directProfile = $derived.by(() => {
    if (!room?.isDirect || !room.directUserId) return false;
    const loaded = $joinedMembers[room.roomId];
    const count = loaded
      ? Object.keys(loaded).length
      : (room.joinedMemberCount ?? Object.values(room.members).filter(({ membership }) => membership === "join").length);
    return count <= 2;
  });

  $effect(() => {
    if (!$synced || routed) return;
    syncFromLocation();
    routed = true;
  });

  $effect(() => {
    if (!routed) return;
    const roomId = navigation.roomId ?? null;
    requestAnimationFrame(() => setTimeout(() => (navigation.roomId ?? null) === roomId && selectRoom(roomId)));
  });

  $effect(() => {
    if ($sessionExpired) location.replace(ROUTES.login);
  });

  const index = $derived(panes.indexOf(navigation.pane));

  const go = (pane: Pane) => (navigation.pane = pane);

  const toggleMembers = () =>
    mobile && directProfile && room?.directUserId
      ? openFullProfile(room.directUserId, room.roomId)
      : mobile ? go(navigation.pane === "members" ? "chat" : "members") : (membersOpen = !membersOpen);

  const onpointerdown = (event: PointerEvent) => {
    if (!mobile || event.pointerType === "mouse") return;
    if (event.clientX < EDGE_GUARD || event.clientX > width - EDGE_GUARD) return;

    start = { x: event.clientX, y: event.clientY, t: performance.now() };
    axis = undefined;
    pointerId = event.pointerId;
  };

  const onpointermove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;

    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;

    if (!axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_LOCK) return;
      axis = Math.abs(dx) > Math.abs(dy) && !(dx < 0 && navigation.pane === "chat") ? "x" : "y";
      if (axis === "x") {
        dragging = true;
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      }
    }

    if (axis !== "x") return;

    const atEdge = (dx > 0 && index === 0) || (dx < 0 && index === panes.length - 1);
    offset = atEdge ? 0 : dx;
  };

  const onpointerup = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    pointerId = undefined;

    if (axis === "x") {
      const velocity = offset / Math.max(1, performance.now() - start.t);
      const passed = Math.abs(offset) > width * COMMIT_RATIO || Math.abs(velocity) > COMMIT_VELOCITY;
      const direction = offset < 0 ? 1 : -1;
      const next = panes[index + direction];

      if (passed && next) go(next);
    }

    dragging = false;
    offset = 0;
    axis = undefined;
  };

  onMount(() => {
    const query = matchMedia(MOBILE_QUERY);
    const update = () => (mobile = query.matches);

    update();
    if (!startMatrix()) location.replace(ROUTES.login);

    const onpopstate = () => routed && syncFromLocation();

    query.addEventListener("change", update);
    addEventListener("popstate", onpopstate);

    return () => {
      query.removeEventListener("change", update);
      removeEventListener("popstate", onpopstate);
    };
  });

  const unfull = (event: KeyboardEvent) => event.key === "Escape" && document.fullscreenElement && (event.preventDefault(), event.stopPropagation(), document.exitFullscreen().catch(() => undefined));
</script>

<svelte:window onkeydowncapture={unfull} />

<RestoreHistory />

<div
  class="shell"
  class:mobile
  class:dragging
  class:members-hidden={!membersOpen}
  class:profile={directProfile}
  bind:clientWidth={width}
  style:--offset={`${offset}px`}
  style:--index={index}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
>
  <div class="track">
    <IncomingCall />
    <div class="pane left col" inert={mobile && navigation.pane !== "channels"}>
      <div class="row-nw flex-max min-0">
        <SpaceRail />
        <div class="flex-max min-0">
          <ChannelList onpick={() => go("chat")} />
        </div>
      </div>
      <VoicePanel />
      {#if footer}
        <footer class="account hairline-t">
          {@render footer()}
        </footer>
      {/if}
    </div>

    <div class="pane centre-pane min-0" inert={mobile && navigation.pane !== "chat"}>
      {#if navigation.browsing}
        <BrowseChannels onchannels={() => go("channels")} />
      {:else}
        <Chat onchannels={() => go("channels")} onmembers={toggleMembers} />
      {/if}
      {#if mobile && navigation.pane !== "chat"}
        <button class="scrim ghost" aria-label="chat" tabindex="-1" onclick={() => go("chat")}></button>
      {/if}
    </div>

    <div class="pane right" inert={mobile && navigation.pane !== "members"}>
      {#if directProfile}
        <UserProfile onclose={mobile ? () => go("chat") : undefined} />
      {:else}
        <MemberList onclose={mobile ? () => go("chat") : undefined} />
      {/if}
    </div>
  </div>
</div>

<MiniPlayer />
<QuickSwitcher />
<Lightbox />
<MiniProfile />
<FullProfile />
<RoomPrompts />
{#if $inviting}
  <InviteDialog roomId={$inviting} roomName={$roomStore[$inviting as keyof typeof $roomStore]?.name ?? $inviting} onclose={() => inviting.set(null)} />
{/if}
{#if roomSettings.roomId}
  {#key roomSettings.roomId}
    <RoomSettings roomId={roomSettings.roomId} initial={roomSettings.section} onclose={() => (roomSettings.roomId = null)} />
  {/key}
{/if}

<style>
  .shell {
    --left: 308px;
    --right: 240px;
    --right-profile: 300px;

    width: 100%;
    height: 100dvh;
    overflow: clip;
    background-color: var(--colours-background);
  }

  .track {
    height: 100%;
    display: grid;
    grid-template-rows: minmax(0, 100%);
    grid-template-columns: var(--left) minmax(0, 1fr) var(--right);
    transition: grid-template-columns var(--azure-duration-glide) var(--azure-ease-fluid);
  }

  .members-hidden .track {
    grid-template-columns: var(--left) minmax(0, 1fr) 0;
  }

  .pane {
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: clip;
    position: relative;
  }

  .account {
    flex: none;
    padding: 6px var(--azure-spacing-sm) 6px var(--azure-spacing-sm);
    padding-bottom: max(6px, env(safe-area-inset-bottom));
    padding-left: max(var(--azure-spacing-sm), env(safe-area-inset-left));
    background-color: color-mix(in oklab, var(--colours-foreground) 70%, black);
    border-right: 1px solid var(--colours-outline-hairline);
  }

  .right {
    display: flex;
    justify-content: flex-end;
  }

  .profile {
    --right: var(--right-profile);
  }

  .shell:not(.mobile) .right > :global(*) {
    width: var(--right);
    flex: none;
  }

  .mobile .right > :global(*) {
    width: 100%;
  }

  .mobile :global(*) {
    touch-action: pan-y;
  }

  .scrim {
    position: absolute;
    inset: 0;
    z-index: var(--azure-z-overlay);
    background-color: var(--colours-scrim);
  }

  .mobile {
    touch-action: pan-y;
  }

  .mobile .track {
    width: 300%;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    transform: translate3d(calc(var(--index) * -100% / 3 + var(--offset)), 0, 0);
    transition: transform var(--azure-duration-glide) var(--azure-ease-fluid);
    will-change: transform;
  }

  .mobile.dragging .track {
    transition: none;
  }

  .mobile.dragging {
    user-select: none;
  }
</style>
