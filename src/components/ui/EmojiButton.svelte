<script lang="ts">
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { getEmojiURL } from "../../scripts/misc/emoji";
  import { twemojiFile } from "../../scripts/misc/emoji-data";
  import { tooltip } from "../../scripts/misc/tooltip";
  import { useEmoji } from "../../scripts/settings/emoji";
  import EmojiPicker from "../app/EmojiPicker.svelte";

  let { oninsert, ongif, size = 36, class: className = "" }: { oninsert: (unicode: string) => void; ongif?: () => void; size?: number; class?: string } = $props();

  const FACES = ["😀", "😄", "😁", "😆", "😊", "😉", "😎", "🤩", "🥳", "😺", "🙂", "🤗"];

  const label = getLocalisedText(undefined, "emoji", "open_picker") as string;

  let button: HTMLButtonElement | undefined = $state();
  let picker: EmojiPicker | undefined = $state();
  let open = $state(false);
  let face = $state(FACES[0]);

  export const dismiss = () => picker?.dismiss();

  const shuffle = () => (face = FACES[Math.floor(Math.random() * FACES.length)]);

  const insert = (unicode: string, keep: boolean) => (oninsert(unicode), useEmoji(unicode), keep && (open = true));
</script>

<button
  type="button"
  class="emoji-button ghost press {className}"
  class:open
  style:--size="{size}px"
  aria-label={label}
  aria-expanded={open}
  aria-haspopup="dialog"
  use:tooltip={label}
  bind:this={button}
  onmouseenter={shuffle}
  onclick={() => (open ? picker?.dismiss() : (open = true))}
>
  <img src={getEmojiURL(twemojiFile(face))} alt="" width="20" height="20" draggable="false" />
</button>

{#if open && button}
  <EmojiPicker bind:this={picker} anchor={button} oninsert={insert} onclose={() => (open = false)} {ongif} />
{/if}

<style>
  .emoji-button {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--size);
    height: var(--size);
    border-radius: var(--azure-radius-sm);
  }

  img {
    width: 20px;
    height: 20px;
    filter: grayscale(1) brightness(1.6);
    opacity: 0.45;
    transition:
      filter var(--azure-duration-fast) var(--azure-ease-out),
      opacity var(--azure-duration-fast) var(--azure-ease-out),
      transform var(--azure-duration-md) var(--azure-ease-spring);
  }

  .emoji-button:is(:hover, :focus-visible, .open) img {
    filter: none;
    opacity: 1;
    transform: scale(1.14);
  }
</style>
