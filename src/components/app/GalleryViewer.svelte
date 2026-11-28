<script lang="ts" generics="T extends { id: string; content: Record<string, any>; sender: string; ts: number }">
  import type { Snippet } from "svelte";
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { dismissible } from "../../scripts/misc/dismiss.svelte";
  import { haze } from "../../scripts/misc/haze";
  import { MENU_ICONS } from "../../scripts/misc/icons";
  import { portal } from "../../scripts/misc/portal";
  import { profile } from "../../scripts/misc/usermenu";
  import { lightbox } from "../../scripts/stores/lightbox";
  import { clock, plainDates, whenLabel } from "../../scripts/misc/when";
  import { gifboxOf } from "../../scripts/settings/gifs";
  import GifTile from "./media/GifTile.svelte";
  import { SETTINGS_ICONS } from "../settings/icons";
  import Avatar from "../ui/Avatar.svelte";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import LikeButton from "../ui/LikeButton.svelte";
  import MessageMedia from "./media/MessageMedia.svelte";

  let {
    items,
    index = $bindable(),
    senderOf,
    nameOf,
    oncontext,
    reactions,
    replies,
    likeOf,
    onlike,
    onclose,
  }: {
    items: T[];
    index: number;
    senderOf: (userId: string) => { name: string; avatar?: string };
    nameOf: (item: T) => string;
    oncontext: (event: MouseEvent, item: T) => void;
    reactions: Snippet<[T]>;
    replies: Snippet<[T]>;
    likeOf: (item: T) => { count: number; own: boolean };
    onlike: (item: T) => void;
    onclose: () => void;
  } = $props();

  const text = (key: string) => getLocalisedText(undefined, "gallery", key) as string;

  const exit = dismissible(() => onclose());

  const item = $derived(items[index]);
  const sender = $derived(item && senderOf(item.sender));

  const WINDOW = 24;

  const windowed = $derived.by(() => {
    const start = Math.min(Math.max(0, index - WINDOW / 2), Math.max(0, items.length - WINDOW));
    return Array.from({ length: Math.min(WINDOW, items.length) }, (_, offset) => start + offset);
  });

  const fill = (position: number) => text("position").replace("{index}", String(position + 1)).replace("{count}", String(items.length));

  const step = (by: number) => (index = Math.min(items.length - 1, Math.max(0, index + by)));

  let swept = 0;
  let resting = 0;
  let spent = false;

  const onwheel = (event: WheelEvent) => {
    const now = performance.now();
    now - resting > 180 && ((swept = 0), (spent = false));
    resting = now;
    swept += Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    !spent && Math.abs(swept) >= 40 && ((spent = true), step(Math.sign(swept)));
  };

  const onkeydown = (event: KeyboardEvent) =>
    !$lightbox &&
    !event.defaultPrevented &&
    (event.key === "Escape" || !(event.target as HTMLElement).closest("input, textarea, [contenteditable]")) &&
    ({ Escape: exit.close, ArrowLeft: () => step(-1), ArrowRight: () => step(1) } as Record<string, () => void>)[event.key]?.();
</script>

<svelte:window {onkeydown} />

<span class="portal-anchor" hidden></span>
<div class="layer col centre" class:closing={exit.closing} role="presentation" use:portal>
  <button type="button" class="scrim modal-scrim ghost" tabindex="-1" aria-hidden="true" onclick={exit.close}></button>
  {#if item}
    <div class="viewer modal-sheet" role="dialog" aria-modal="true" aria-label={nameOf(item)} tabindex="-1" inert={exit.closing} onanimationend={exit.onanimationend}>
      <section class="stage" oncontextmenu={(event) => oncontext(event, item)} {onwheel}>
        {#key item.id}
          <div class="media" in:haze={{ blur: 8, scale: 0.98, duration: 360 }}>
            {#if gifboxOf(item.content)}
              <GifTile url={gifboxOf(item.content)!} fit="contain" />
            {:else}
              <MessageMedia content={item.content} sender={sender?.name} ts={item.ts} stage />
            {/if}
          </div>
        {/key}
        {#if items.length > 1}
          <nav class="pager row-nw align-centre gap-sm" aria-label={text("pager")}>
            <button type="button" class="arrow ghost press row centre" aria-label={text("previous")} disabled={index === 0} onclick={() => step(-1)}><Icon d={SETTINGS_ICONS.back} size={18} /></button>
            <div class="bars row-nw flex-max">
              {#each windowed as position (position)}
                <button type="button" class="bar ghost" class:seen={position < index} class:current={position === index} aria-label={fill(position)} aria-current={position === index} onclick={() => (index = position)}><span></span></button>
              {/each}
            </div>
            <button type="button" class="arrow next ghost press row centre" aria-label={text("next")} disabled={index === items.length - 1} onclick={() => step(1)}><Icon d={SETTINGS_ICONS.back} size={18} /></button>
          </nav>
        {/if}
      </section>
      <aside class="side col min-0">
        <header class="author row-nw align-centre gap-sm">
          <button type="button" class="ghost press row" aria-label={sender?.name} use:profile={{ userId: item.sender }}><Avatar name={sender?.name ?? ""} url={sender?.avatar} size="32px" radius="50%" /></button>
          <span class="col min-0 flex-max">
            <button type="button" class="who sm bold truncate ghost" use:profile={{ userId: item.sender }}>{sender?.name}</button>
            <span class="xs faint truncate">{whenLabel(item.ts, $plainDates, $clock)} · {nameOf(item)}</span>
          </span>
          <LikeButton {...likeOf(item)} label={text("like")} onlike={() => onlike(item)} />
          <Button variant="quiet" icon={MENU_ICONS.close} aria-label={text("close")} onclick={exit.close} />
        </header>
        <div class="reacts">{@render reactions(item)}</div>
        <div class="replies flex-max min-0">
          {#key item.id}{@render replies(item)}{/key}
        </div>
      </aside>
    </div>
  {/if}
</div>

<style>
  .layer {
    position: fixed;
    inset: 0;
    z-index: calc(var(--azure-z-overlay) - 1);
    padding: var(--azure-spacing-lg);
  }

  .scrim {
    position: absolute;
    inset: 0;
    background-color: var(--colours-scrim);
    backdrop-filter: blur(6px);
  }

  .viewer {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 380px;
    width: min(100%, 1280px);
    height: min(100%, 880px);
    overflow: clip;
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-background);
  }

  .stage {
    position: relative;
    display: grid;
    min-height: 0;
    background-color: black;
  }

  .media {
    grid-area: 1 / 1 / 2;
    min-height: 0;
  }

  .stage {
    grid-template-rows: minmax(0, 1fr) auto;
  }

  .pager {
    padding: var(--azure-spacing-sm) var(--azure-spacing-md) var(--azure-spacing-md);
  }

  .arrow {
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    color: white;
    background-color: color-mix(in oklab, white 10%, transparent);
    backdrop-filter: blur(12px);
    transition:
      background-color var(--azure-duration-fast) var(--azure-ease-out),
      opacity var(--azure-duration-fast) var(--azure-ease-out);
  }

  .arrow:hover:not(:disabled) {
    background-color: color-mix(in oklab, white 20%, transparent);
  }

  .arrow:disabled {
    opacity: 0.3;
  }

  .arrow.next :global(svg) {
    rotate: 180deg;
  }

  .bars {
    gap: 4px;
    min-width: 0;
  }

  .bar {
    flex: 1;
    min-width: 0;
    padding: 8px 0;
  }

  .bar span {
    display: block;
    height: 3px;
    border-radius: 2px;
    background-color: color-mix(in oklab, white 22%, transparent);
    transition:
      background-color 320ms cubic-bezier(0.32, 0.72, 0, 1),
      scale 320ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .bar.seen span {
    background-color: color-mix(in oklab, white 55%, transparent);
  }

  .bar.current span {
    background-color: white;
    scale: 1 1.6;
  }

  .bar:hover span {
    background-color: color-mix(in oklab, white 80%, transparent);
  }

  .side {
    border-left: 1px solid var(--colours-outline-hairline);
  }

  .author {
    flex: none;
    padding: var(--azure-spacing-md) var(--azure-spacing-md) 0;
    color: var(--colours-text-strong);
  }

  .who {
    align-self: flex-start;
    max-width: 100%;
    padding: 0;
    color: inherit;
    text-align: left;
  }

  .who:hover {
    text-decoration: underline;
  }

  .reacts {
    flex: none;
    padding: var(--azure-spacing-sm) var(--azure-spacing-md);
    border-bottom: 1px solid var(--colours-outline-hairline);
  }

  .reacts :global(.reaction-add) {
    opacity: 1;
  }

  .replies {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  @media (max-width: 767px) {
    .layer {
      padding: 0;
    }

    .viewer {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 45%) minmax(0, 1fr);
      width: 100%;
      height: 100%;
      border-radius: 0;
    }

    .side {
      border-left: 0;
      border-top: 1px solid var(--colours-outline-hairline);
    }
  }
</style>
