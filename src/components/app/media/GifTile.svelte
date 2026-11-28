<script lang="ts">
  import { resolveGifbox, type Gifbox } from "../../../scripts/settings/gifs";

  let { url, fit = "cover", onresolve, onopen }: { url: string; fit?: "cover" | "contain"; onresolve?: (box: Gifbox) => void; onopen?: () => void } = $props();

  let box = $state<Gifbox | null>(null);

  $effect(() => {
    let live = true;
    resolveGifbox(url).then((value) => live && value && ((box = value), onresolve?.(value)));
    return () => (live = false);
  });
</script>

<button type="button" class="gif ghost" style:--fit={fit} aria-label={box?.title ?? "GIF"} onclick={onopen} disabled={!onopen}>
  {#if box}
    <video src={box.video} poster={box.image} autoplay loop muted playsinline disablepictureinpicture></video>
  {/if}
</button>

<style>
  .gif {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    background-color: var(--colours-surface);
  }

  video {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: var(--fit);
  }
</style>
