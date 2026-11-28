<script lang="ts" module>
  import type { Pill as DraftPill } from "../../scripts/misc/mentions";

  export type PostDraft = { id: number; title: string; body: string; marks: DraftPill[]; cover: File; preview: string; progress: number; failed: boolean };
</script>

<script lang="ts" generics="T extends { id: string; content: Record<string, any>; sender: string; ts: number; status?: string }">
  import { lightbox } from "../../scripts/stores/lightbox";
  import type { Snippet } from "svelte";
  import { flip } from "svelte/animate";
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { haze } from "../../scripts/misc/haze";
  import { MENU_ICONS, ROOM_ICONS } from "../../scripts/misc/icons";
  import { nearViewport } from "../../scripts/misc/lazy";
  import type { Pill } from "../../scripts/misc/mentions";
  import { postOf } from "../../scripts/misc/posts";
  import { profile } from "../../scripts/misc/usermenu";
  import { clock, plainDates, whenLabel } from "../../scripts/misc/when";
  import { fluid } from "../auth/motion";
  import { SETTINGS_ICONS } from "../settings/icons";
  import Avatar from "../ui/Avatar.svelte";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import RollCount from "../ui/RollCount.svelte";
  import LikeButton from "../ui/LikeButton.svelte";
  import SortPill from "../ui/SortPill.svelte";
  import Skeleton from "../ui/Skeleton.svelte";
  import EditorField from "./EditorField.svelte";
  import EmojiButton from "../ui/EmojiButton.svelte";
  import MessageMedia from "./media/MessageMedia.svelte";

  type Sort = "activity" | "date" | "popular";

  let {
    items,
    more,
    onmore,
    canPost,
    senderOf,
    threadOf,
    scoreOf,
    likeOf,
    onreact,
    oncontext,
    onpost,
    drafts = [],
    onretry,
    ondiscard,
    body,
    reactions,
    replies,
  }: {
    items: T[];
    more: boolean;
    onmore: () => void;
    canPost: boolean;
    senderOf: (userId: string) => { name: string; avatar?: string };
    threadOf: (item: T) => { count: number; latest?: number };
    scoreOf: (item: T) => number;
    likeOf: (item: T) => { count: number; own: boolean };
    onreact: (item: T, key?: string) => void;
    oncontext: (event: MouseEvent, item: T) => void;
    onpost: (title: string, body: string, pills: Pill[], cover?: File) => void;
    drafts?: PostDraft[];
    onretry: (id: number) => void;
    ondiscard: (id: number) => void;
    body: Snippet<[Record<string, any>]>;
    reactions: Snippet<[T]>;
    replies: Snippet<[T]>;
  } = $props();

  const SORTS: Sort[] = ["activity", "date", "popular"];

  const text = (key: string) => getLocalisedText(undefined, "forum", key) as string;

  let sort = $state<Sort>("activity");
  let ascending = $state(false);
  let reading = $state<string | null>(null);
  let writing = $state(false);
  let title = $state("");
  let draft = $state("");
  let pills = $state<Pill[]>([]);
  let cover = $state<File | null>(null);
  let editor: EditorField | undefined = $state();
  let chooser: HTMLInputElement | undefined = $state();

  const preview = $derived(cover && URL.createObjectURL(cover));

  $effect(() => () => preview && URL.revokeObjectURL(preview));

  const POSTABLE = ["m.text", "m.notice"];

  const activityOf = (item: T) => threadOf(item).latest ?? item.ts;

  const ORDER: Record<Sort, (a: T, b: T) => number> = {
    activity: (a, b) => activityOf(a) - activityOf(b),
    date: (a, b) => a.ts - b.ts,
    popular: (a, b) => scoreOf(a) - scoreOf(b) || a.ts - b.ts,
  };

  const shown = $derived(items.filter((item) => POSTABLE.includes(item.content.msgtype)).toSorted((a, b) => (ascending ? 1 : -1) * ORDER[sort](a, b)));

  const open = $derived(reading ? items.find((item) => item.id === reading) : undefined);

  export const show = (id: string) => (reading = id);


  const close = () => ((writing = false), (title = ""), (draft = ""), (pills = []), (cover = null));

  const publish = () => title.trim() && (onpost(title.trim(), draft.trim(), pills, cover ?? undefined), close());

  const count = (key: string, value: number) => text(value === 1 ? `${key}_one` : key).replace("{count}", String(value));
  const onkeydown = (event: KeyboardEvent) => event.key === "Escape" && open && !$lightbox && !event.defaultPrevented && !document.querySelector("[role=menu], [role=dialog]") && ((reading = null), event.preventDefault());
</script>

<svelte:window {onkeydown} />

<div class="forum flex-max min-0">
  {#if open}
    {@const post = postOf(open.content)}
    {@const sender = senderOf(open.sender)}
    <article class="detail col" in:haze={{ blur: 8, scale: 0.98, duration: 360 }} oncontextmenu={(event) => oncontext(event, open)}>
      <header class="top-bar">
        <button type="button" class="back row-nw align-centre gap-xs sm bold ghost press" aria-label={text("back")} onclick={() => (reading = null)}><Icon d={SETTINGS_ICONS.back} size={16} />{text("posts")}</button>
      </header>
      <div class="scroller col flex-max min-0 edge-fade">
      <div class="lead col gap-md">
        <h2 class="headline">{post.title}</h2>
        <span class="row-nw align-centre gap-sm">
          <button type="button" class="ghost press row" aria-label={sender.name} use:profile={{ userId: open.sender }}><Avatar name={sender.name} url={sender.avatar} size="28px" radius="50%" /></button>
          <button type="button" class="who sm bold truncate ghost" use:profile={{ userId: open.sender }}>{sender.name}</button>
          <span class="xs faint flex-max">{whenLabel(open.ts, $plainDates, $clock)}</span>
          <LikeButton {...likeOf(open)} label={text("like")} onlike={() => onreact(open)} />
        </span>
        {#if post.media}<div class="hero"><MessageMedia content={post.media} sender={sender.name} ts={open.ts} /></div>{/if}
        {#if post.content.body}<div class="copy selectable">{@render body(post.content)}</div>{/if}
        <div class="reacts">{@render reactions(open)}</div>
      </div>
      <div class="replies col flex-max min-0">
        {#key open.id}{@render replies(open)}{/key}
      </div>
      </div>
    </article>
  {:else}
    <div class="list" in:haze={{ blur: 8, scale: 0.98, duration: 360 }}>
      <div class="column col gap-sm">
        <div class="toolbar row align-centre gap-sm">
        {#if canPost}
          <section class="compose col" class:open={writing}>
            {#if writing}
              <div class="col" in:haze={{ blur: 6, scale: 1, duration: 280 }}>
                <div class="draft row-nw gap-sm">
                  <Button variant="quiet" icon={MENU_ICONS.close} aria-label={text("cancel")} onclick={close} />
                  <div class="fields col flex-max min-0">
                    <!-- svelte-ignore a11y_autofocus -->
                    <input class="title headline" type="text" maxlength="200" autofocus placeholder={text("title")} aria-label={text("title")} bind:value={title} onkeydown={(event) => (event.key === "Escape" && close(), event.key === "Enter" && (event.preventDefault(), editor?.focus()))} />
                    <EditorField bind:this={editor} bind:value={draft} bind:pills label={text("body_hint")} onsubmit={publish} onkey={(event) => event.key === "Escape" && close()} />
                  </div>
                  <button type="button" class="cover row centre ghost press" class:filled={!!preview} aria-label={text(preview ? "cover_remove" : "cover")} onclick={() => (preview ? (cover = null) : chooser?.click())}>
                    {#if preview}<img src={preview} alt="" /><span class="drop row centre"><Icon d={MENU_ICONS.close} size={18} /></span>{:else}<Icon d={MENU_ICONS.image} size={24} />{/if}
                  </button>
                  <input bind:this={chooser} type="file" accept="image/*,video/*" hidden onchange={(event) => ((cover = event.currentTarget.files?.[0] ?? null), (event.currentTarget.value = ""))} />
                </div>
                <footer class="bar-foot row-nw align-centre gap-sm">
                  <EmojiButton oninsert={(unicode) => editor?.insert(unicode)} />
                  <span class="flex-max"></span>
                  <Button variant="link" outlined icon={MENU_ICONS.article} disabled={!title.trim()} onclick={publish}>{text("publish")}</Button>
                </footer>
              </div>
            {:else}
              <button type="button" class="start row-nw align-centre gap-sm ghost press" onclick={() => (writing = true)}>
                <Icon d={MENU_ICONS.article} size={20} />
                <span class="muted">{text("start")}</span>
              </button>
            {/if}
          </section>
        {/if}
        {#if shown.length && !writing}
          <SortPill options={SORTS} bind:sort bind:ascending floating={false} label={text("sort")} labelOf={text} directionLabel={(up) => text(up ? "ascending" : "descending")} />
        {/if}
        </div>
        {#if drafts.length}
          <ol class="posts col gap-sm">
            {#each drafts as draft (draft.id)}
              <li transition:haze>
                <div class="post pending row-nw gap-md" class:failed={draft.failed}>
                  <span class="thumb uploading" style:--progress={draft.progress}><img src={draft.preview} alt="" /></span>
                  <span class="col gap-xs min-0 flex-max">
                    <span class="name bold clamp">{draft.title}</span>
                    {#if draft.body}<span class="sm muted clamp">{draft.body}</span>{/if}
                    <span class="meta row-nw align-centre gap-sm xs min-0">
                      {#if draft.failed}
                        <span class="danger">{text("upload_failed")}</span>
                        <button type="button" class="inline xs bold ghost press" onclick={() => onretry(draft.id)}>{text("retry")}</button>
                        <button type="button" class="inline xs bold ghost press" onclick={() => ondiscard(draft.id)}>{text("discard")}</button>
                      {:else}
                        <span class="faint">{text("uploading").replace("{percent}", String(Math.round(draft.progress * 100)))}</span>
                      {/if}
                    </span>
                  </span>
                </div>
              </li>
            {/each}
          </ol>
        {/if}
        {#if shown.length}
          <ol class="posts col gap-sm">
            {#each shown as item (item.id)}
              {@const post = postOf(item.content)}
              {@const sender = senderOf(item.sender)}
              {@const thread = threadOf(item)}
              <li animate:flip={{ duration: 420, easing: fluid }} in:haze>
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="post row-nw gap-md" class:sending={item.status === "sending"} class:failed={item.status === "failed"} role="button" tabindex="0" oncontextmenu={(event) => oncontext(event, item)} onclick={() => (reading = item.id)} onkeydown={(event) => event.key === "Enter" && event.target === event.currentTarget && (reading = item.id)}>
                  <button type="button" class="ghost press row" aria-label={sender.name} use:profile={{ userId: item.sender }}><Avatar name={sender.name} url={sender.avatar} size="36px" radius="50%" /></button>
                  <span class="summary col gap-xs min-0 flex-max">
                    <span class="name bold clamp">{post.title}</span>
                    {#if post.content.body}<span class="sm muted clamp">{post.content.body}</span>{/if}
                    <span class="meta row-nw align-centre gap-sm xs faint min-0">
                      <button type="button" class="who truncate ghost" use:profile={{ userId: item.sender }}>{sender.name}</button>
                      <span>·</span>
                      <span class="flex-none">{item.status === "sending" ? text("posting") : item.status === "failed" ? text("post_failed") : whenLabel(item.ts, $plainDates, $clock)}</span>
                      {#if item.status !== "sending"}<span>·</span><LikeButton {...likeOf(item)} label={text("like")} onlike={() => onreact(item)} compact />{/if}
                      {#if thread.count}
                        <span class="stat row-nw align-centre gap-xs"><Icon d={MENU_ICONS.thread} size={14} /><RollCount value={thread.count} text={count("replies", thread.count)} /></span>
                        {#if thread.latest}<span class="truncate">{text("last").replace("{when}", whenLabel(thread.latest, $plainDates, $clock))}</span>{/if}
                      {/if}
                    </span>
                  </span>
                  {#if post.media}<span class="thumb"><MessageMedia content={post.media} sender={sender.name} ts={item.ts} tile /></span>{/if}
                </div>
              </li>
            {/each}
          </ol>
        {:else if more}
          {#key items.length}<span class="sentinel" use:nearViewport={onmore}></span>{/key}
    <Skeleton kind="posts" count={5} />
        {:else}
          <div class="empty col centre gap-sm" in:haze>
            <span class="glyph row centre"><Icon d={ROOM_ICONS.forum} size={28} /></span>
            <p class="lg bold">{text("empty_title")}</p>
            <p class="sm muted">{text("empty_body")}</p>
          </div>
        {/if}
        {#if more && shown.length}
          {#key items.length}
            <span class="sentinel" use:nearViewport={onmore}></span>
          {/key}
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .forum {
    position: relative;
    display: grid;
    min-height: 0;
    container-type: inline-size;
  }

  .list,
  .detail,
  .scroller {
    grid-area: 1 / 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }

  .column {
    width: min(100%, 760px);
    margin: 0 auto;
    padding: var(--azure-spacing-lg) var(--azure-spacing-md);
  }

  .post {
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-surface);
    transition: background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .toolbar {
    justify-content: flex-end;
  }

  .compose {
    flex: 1 1 240px;
    border-radius: var(--azure-radius-lg);
    border: 1px solid color-mix(in oklab, white 6%, transparent);
    background-color: var(--colours-surface);
  }

  .compose.open {
    flex-basis: 100%;
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-background);
  }

  .draft {
    align-items: flex-start;
    padding: var(--azure-spacing-sm) var(--azure-spacing-sm) var(--azure-spacing-md);
  }

  .fields {
    gap: 2px;
    padding-top: 6px;
    min-height: 72px;
  }

  .fields :global(:is(textarea, .mirror)) {
    padding: 0;
  }

  .cover {
    position: relative;
    flex: none;
    width: 76px;
    height: 76px;
    overflow: clip;
    border-radius: var(--azure-radius-md);
    color: var(--colours-text-muted);
    background-color: var(--colours-surface);
    transition:
      color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      scale 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .cover:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .drop {
    position: absolute;
    inset: 0;
    color: white;
    background-color: rgb(0 0 0 / 0.45);
    opacity: 0;
    transition: opacity 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .cover:hover .drop {
    opacity: 1;
  }

  .bar-foot {
    padding: var(--azure-spacing-sm);
    border-top: 1px solid var(--colours-outline-hairline);
  }

  .start {
    width: 100%;
    padding: var(--azure-spacing-sm) var(--azure-spacing-md);
    font-size: var(--text-md);
    color: var(--colours-text-muted);
    border-radius: inherit;
    text-align: left;
  }

  .start:hover,
  .post:hover {
    background-color: var(--colours-surface-hover);
  }

  .title.headline {
    font-size: 20px;
  }

  .title {
    width: 100%;
    font: inherit;
    padding: 0;
    border: 0;
    outline: none;
    color: var(--colours-text-strong);
    background: none;
  }


  .posts {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .post {
    position: relative;
    align-items: flex-start;
    padding: var(--azure-spacing-md);
    cursor: pointer;
    outline: none;
  }

  .name {
    color: var(--colours-text-strong);
  }

  .clamp {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow-wrap: anywhere;
  }

  .summary {
    align-self: stretch;
  }

  .meta {
    margin-top: auto;
    padding-top: 2px;
  }

  .stat {
    flex: none;
    color: var(--colours-text-muted);
  }

  .flex-none {
    flex: none;
  }

  .detail {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .top-bar {
    width: min(100%, 760px);
    margin: 0 auto;
    padding: var(--azure-spacing-md) var(--azure-spacing-lg) 0;
  }

  .back {
    align-self: flex-start;
    margin-left: -4px;
    padding: 0;
    color: var(--colours-text-muted);
    transition: color var(--azure-duration-fast) var(--azure-ease-out);
  }

  .back:hover {
    color: var(--colours-text-strong);
  }

  .lead {
    width: min(100%, 760px);
    margin: 0 auto;
    padding: var(--azure-spacing-md) var(--azure-spacing-lg) var(--azure-spacing-sm);
    color: var(--colours-text-strong);
  }

  .post.sending,
  .post.pending:not(.failed) {
    opacity: 0.6;
  }

  .post.failed .meta {
    color: var(--colours-danger);
  }

  .uploading {
    position: relative;
  }

  .uploading img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: blur(2px) brightness(0.7);
  }

  .uploading::after {
    content: "";
    position: absolute;
    inset: auto 6px 6px;
    height: 3px;
    border-radius: 2px;
    background: linear-gradient(white, white) left / calc(var(--progress) * 100%) 100% no-repeat, rgb(255 255 255 / 0.25);
    transition: background-size 200ms linear;
  }

  .failed .uploading::after {
    display: none;
  }

  .inline {
    padding: 0;
    color: var(--colours-text-muted);
  }

  .inline:hover {
    color: var(--colours-text-strong);
  }

  .danger {
    color: var(--colours-danger);
  }

  .thumb {
    display: block;
    flex: none;
    width: 96px;
    height: 72px;
    overflow: clip;
    border-radius: var(--azure-radius-md);
  }

  .hero {
    max-width: 100%;
  }

  .who {
    min-width: 0;
    padding: 0;
    color: inherit;
    text-align: left;
  }

  .who:hover {
    color: var(--colours-text-strong);
    text-decoration: underline;
  }

  .headline {
    margin: 0;
    font-weight: 700;
    font-size: 24px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .copy {
    line-height: 1.55;
    overflow-wrap: anywhere;
  }

  .reacts :global(.reaction-add) {
    opacity: 1;
  }

  .replies {
    position: relative;
    width: min(100%, 760px);
    margin: 0 auto;
  }

  .empty {
    min-height: 50vh;
    text-align: center;
    color: var(--colours-text-strong);
  }

  .empty p {
    margin: 0;
  }

  .glyph {
    width: 64px;
    height: 64px;
    border-radius: 30%;
    color: var(--colours-accent);
    background-color: var(--colours-accent-faint);
  }

  .sentinel {
    display: block;
    height: 1px;
  }

  @container (max-width: 520px) {
    .toolbar {
      flex-direction: column;
      align-items: stretch;
    }

    .compose {
      flex: none;
    }

    .toolbar :global(:is(.sorter, .modes)) {
      flex: 1;
    }

    .meta {
      flex-wrap: wrap;
      row-gap: 2px;
    }

    .thumb {
      width: 64px;
      height: 64px;
    }
  }
</style>
