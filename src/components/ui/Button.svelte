<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import LoadingDots from "./LoadingDots.svelte";

  type Props = HTMLButtonAttributes & {
    variant?: "secondary" | "primary" | "danger" | "quiet" | "quiet-danger" | "link" | "outline" | "text";
    outlined?: boolean;
    large?: boolean;
    loading?: boolean;
    icon?: string;
    children?: Snippet;
  };

  let { variant = "secondary", large = false, outlined = false, loading = false, icon, children, class: className = "", type = "button", onclick, ...rest }: Props = $props();
</script>

<button {type} class={["button", variant, className, { large, outlined, loading, icon: !children, collapsible: !!icon && !!children }]} aria-busy={loading} {...rest} onclick={loading ? (event) => event.preventDefault() : onclick}>
  {#if icon}<Icon d={icon} size={children ? 16 : large ? 22 : 18} />{/if}
  {#if children}<span class="button-label">{@render children()}</span>{/if}
  {#if loading}<span class="button-loader"><LoadingDots /></span>{/if}
</button>

<style>
  .loading {
    position: relative;
    pointer-events: none;
  }

  .loading > :global(:not(.button-loader)) {
    visibility: hidden;
  }

  .button-loader {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }

  .button-loader :global(.dots span) {
    background-color: currentColor;
  }
</style>
