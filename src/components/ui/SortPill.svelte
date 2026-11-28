<script lang="ts" generics="S extends string">
  import { MENU_ICONS } from "../../scripts/misc/icons";
  import { tooltip } from "../../scripts/misc/tooltip";
  import Icon from "./Icon.svelte";

  let {
    options,
    sort = $bindable(),
    ascending = $bindable(false),
    label,
    labelOf,
    directionLabel,
    viewLabel,
    onview,
    floating = true,
    scrolling = false,
  }: {
    options: S[];
    sort: S;
    ascending?: boolean;
    label: string;
    labelOf: (option: S) => string;
    directionLabel?: (ascending: boolean) => string;
    viewLabel?: string;
    onview?: (event: MouseEvent) => void;
    floating?: boolean;
    scrolling?: boolean;
  } = $props();
</script>

<div class="overlay" class:floating class:scrolling>
  <div class="sorter row-nw align-centre" class:edge-fade-x={scrolling}>
    <div class="modes row-nw" role="radiogroup" aria-label={label} style:--index={options.indexOf(sort)} style:--count={options.length}>
      <span class="thumb" aria-hidden="true"></span>
      {#each options as option (option)}
        <button type="button" class="mode ghost press xs bold" role="radio" aria-checked={sort === option} onclick={() => (sort = option)}>{labelOf(option)}</button>
      {/each}
    </div>
    {#if directionLabel}
      <button type="button" class="direction ghost press row centre" class:up={ascending} aria-label={directionLabel(ascending)} aria-pressed={ascending} use:tooltip={directionLabel(ascending)} onclick={() => (ascending = !ascending)}>
        <Icon d={MENU_ICONS.arrow} size={16} />
      </button>
    {/if}
    {#if onview}
      <button type="button" class="direction ghost press row centre" aria-label={viewLabel} aria-haspopup="menu" use:tooltip={viewLabel ?? ""} onclick={onview}>
        <Icon d={MENU_ICONS.settings} size={16} />
      </button>
    {/if}
  </div>
</div>

<style>
  .overlay {
    display: flex;
    justify-content: flex-end;
    align-items: flex-start;
  }

  .overlay.floating {
    position: sticky;
    top: 0;
    z-index: 2;
    height: 0;
  }

  .scrolling,
  .scrolling .sorter {
    min-width: 0;
  }

  .scrolling .sorter {
    flex: 1;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }

  .scrolling .modes {
    flex: 1 0 auto;
  }

  .overlay:not(.floating) .sorter {
    margin: 0;
  }

  .sorter {
    gap: 2px;
    margin: var(--azure-spacing-sm);
    padding: 3px;
    border-radius: var(--azure-radius-pill);
    border: 1px solid color-mix(in oklab, white 12%, transparent);
    background-color: color-mix(in oklab, var(--colours-background) 50%, transparent);
    backdrop-filter: blur(18px) saturate(1.4);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
  }

  .modes {
    position: relative;
    display: grid;
    grid-auto-columns: 1fr;
    grid-auto-flow: column;
  }

  .thumb {
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(100% / var(--count));
    border-radius: var(--azure-radius-pill);
    background-color: color-mix(in oklab, white 16%, transparent);
    translate: calc(var(--index) * 100%) 0;
    transition: translate 420ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .mode {
    position: relative;
    min-width: 72px;
    padding: 6px 12px;
    border-radius: var(--azure-radius-pill);
    color: color-mix(in oklab, white 70%, transparent);
    transition: color var(--azure-duration-fast) var(--azure-ease-out);
  }

  .mode[aria-checked="true"],
  .mode:hover {
    color: white;
  }

  .direction {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    color: white;
    transition: background-color var(--azure-duration-fast) var(--azure-ease-out);
  }

  .direction:hover {
    background-color: color-mix(in oklab, white 12%, transparent);
  }

  .direction :global(svg) {
    transition: rotate 420ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .direction.up :global(svg) {
    rotate: 180deg;
  }
</style>
