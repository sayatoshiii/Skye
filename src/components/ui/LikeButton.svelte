<script lang="ts">
  import { confetti } from "../../scripts/misc/confetti";
  import { fold, pop } from "../../scripts/misc/haze";
  import { MENU_ICONS } from "../../scripts/misc/icons";
  import Icon from "./Icon.svelte";
  import RollCount from "./RollCount.svelte";

  let { count, own, label, onlike, compact = false }: { count: number; own: boolean; label: string; onlike: () => void; compact?: boolean } = $props();

  const like = (event: MouseEvent) => (event.stopPropagation(), own || confetti(event.currentTarget as Element), onlike());
</script>

<button type="button" class="like row-nw align-centre sm bold ghost press" class:own class:compact aria-pressed={own} aria-label={label} onclick={like}>
  {#key own}<span class="row centre" in:pop={{ deflate: !own }}><Icon d={MENU_ICONS.heart} size={compact ? 13 : 16} /></span>{/key}
  {#if count}<span class="tally" transition:fold><RollCount value={count} /></span>{/if}
</button>

<style>
  .like {
    position: relative;
    flex: none;
    height: 32px;
    padding: 0 10px;
    border-radius: var(--azure-radius-pill);
    color: var(--colours-text-muted);
    transition:
      color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .like:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  .like.own {
    color: var(--colours-danger);
  }

  .like.compact {
    height: 20px;
    margin: 0 -6px;
    padding: 0 6px;
    font-size: var(--text-xs);
  }

  .tally {
    display: inline-flex;
    box-sizing: border-box;
    padding-left: 4px;
  }
</style>
