<script lang="ts">
  import { tick } from "svelte";
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { haze } from "../../scripts/misc/haze";
  import { MENU_ICONS } from "../../scripts/misc/icons";
  import { cleanTags, type FileDetails } from "../../scripts/misc/library";
  import Icon from "../ui/Icon.svelte";

  let { details = $bindable(), meta = "" }: { details: FileDetails; meta?: string } = $props();

  const text = (key: string) => getLocalisedText(undefined, "library", key) as string;

  let draft = $state("");
  let tagging = $state(false);
  let noting = $state(false);
  let tagInput: HTMLInputElement | undefined = $state();
  let noteInput: HTMLTextAreaElement | undefined = $state();

  const commit = () => draft.trim() && ((details.tags = cleanTags([...details.tags, ...draft.split(",")])), (draft = ""));
  const drop = (tag: string) => (details.tags = details.tags.filter((item) => item !== tag));
  const startTag = async () => ((tagging = true), await tick(), tagInput?.focus());
  const startNote = async () => ((noting = true), await tick(), noteInput?.focus());
  const endTag = () => (commit(), (tagging = false));

  const onkeydown = (event: KeyboardEvent) =>
    ["Enter", ","].includes(event.key)
      ? (event.preventDefault(), commit())
      : event.key === "Escape"
        ? (event.preventDefault(), event.stopPropagation(), (draft = ""), (tagging = false))
        : event.key === "Backspace" && !draft && details.tags.length && drop(details.tags.at(-1)!);

  const grow = (node: HTMLTextAreaElement) => {
    const fit = () => ((node.style.height = ""), node.value.includes("\n") || node.scrollHeight > node.clientHeight ? (node.style.height = `${node.scrollHeight}px`) : undefined);
    fit();
    node.addEventListener("input", fit);
    return { destroy: () => node.removeEventListener("input", fit) };
  };
</script>

<div class="details col">
  <input class="title" type="text" maxlength="255" spellcheck="false" bind:value={details.name} aria-label={text("details_name")} />
  {#if meta}<span class="meta xs faint truncate">{meta}</span>{/if}
  <div class="chips row align-centre">
    {#each details.tags as tag (tag)}
      <span class="chip row-nw align-centre xs bold" transition:haze={{ blur: 4, scale: 0.8, duration: 240 }}>
        #{tag}
        <button type="button" class="drop ghost press row centre" aria-label={text("details_remove_tag").replace("{tag}", tag)} onclick={() => drop(tag)}><Icon d={MENU_ICONS.close} size={11} /></button>
      </span>
    {/each}
    {#if tagging}
      <span class="chip editing row-nw align-centre xs bold">
        #<input bind:this={tagInput} type="text" maxlength="32" spellcheck="false" size={Math.max(4, draft.length + 1)} placeholder={text("details_tag")} aria-label={text("details_tags")} bind:value={draft} {onkeydown} onblur={endTag} />
      </span>
    {:else}
      <button type="button" class="pill ghost press row-nw align-centre xs bold" onclick={startTag}><Icon d={MENU_ICONS.add} size={13} />{text("details_tag")}</button>
    {/if}
    {#if !noting && !details.note}
      <button type="button" class="pill ghost press row-nw align-centre xs bold" onclick={startNote}><Icon d={MENU_ICONS.article} size={13} />{text("details_add_note")}</button>
    {/if}
  </div>
  {#if noting || details.note}
    <textarea bind:this={noteInput} class="note" rows="1" maxlength="2000" placeholder={text("details_note_hint")} aria-label={text("details_note")} bind:value={details.note} use:grow onblur={() => !details.note.trim() && (noting = false)} transition:haze={{ blur: 4, scale: 1, duration: 240 }}></textarea>
  {/if}
</div>

<style>
  .details {
    gap: 8px;
    min-width: 0;
  }

  .title {
    width: 100%;
    margin: -4px -8px 0;
    padding: 4px 8px;
    border: 0;
    border-radius: var(--azure-radius-sm);
    outline: none;
    font: inherit;
    font-size: var(--text-md);
    font-weight: 600;
    color: var(--colours-text-strong);
    background: none;
    text-overflow: ellipsis;
    transition: background-color 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .title:hover,
  .title:focus {
    background-color: var(--colours-surface-hover);
  }

  .meta {
    margin-top: -4px;
  }

  .chips {
    gap: 8px;
    padding-top: 4px;
  }

  .chip,
  .pill {
    height: 24px;
    border-radius: var(--azure-radius-pill);
  }

  .chip {
    gap: 2px;
    padding: 0 4px 0 9px;
    color: var(--colours-accent);
    background-color: var(--colours-accent-faint);
  }

  .chip.editing {
    padding-right: 9px;
  }

  .chip input {
    min-width: 0;
    padding: 0;
    border: 0;
    outline: none;
    font: inherit;
    color: inherit;
    background: none;
  }

  .drop {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    color: inherit;
    opacity: 0.7;
    transition:
      opacity 200ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .drop:hover {
    opacity: 1;
    background-color: color-mix(in oklab, var(--colours-accent) 24%, transparent);
  }

  .pill {
    gap: 4px;
    padding: 0 10px 0 8px;
    color: var(--colours-text-muted);
    background-color: var(--colours-surface-hover);
    transition:
      color 200ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .pill:hover {
    color: var(--colours-text-strong);
    background-color: color-mix(in oklab, var(--colours-text-strong) 12%, transparent);
  }

  .note::placeholder {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .note {
    width: 100%;
    display: block;
    box-sizing: border-box;
    padding: 6px 10px;
    border: 0;
    border-radius: var(--azure-radius-md);
    outline: none;
    resize: none;
    font: inherit;
    font-size: var(--text-md);
    line-height: 20px;
    color: var(--colours-text);
    background-color: var(--colours-surface-hover);
  }
</style>
