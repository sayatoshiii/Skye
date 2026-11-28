<script lang="ts" module>
  export type PendingFile = { id: number; content: Record<string, any>; preview?: string; progress?: number; failed: boolean };
</script>

<script lang="ts" generics="T extends { id: string; content: Record<string, any>; sender: string; ts: number; status?: string }">
  import { flip } from "svelte/animate";
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { formatBytes, sanitiseFilename } from "../../scripts/matrix/utilities/attachments";
  import { downloadMedia } from "../../scripts/matrix/utilities/download";
  import { isMxc, type MediaSource } from "../../scripts/matrix/utilities/media";
  import { haze } from "../../scripts/misc/haze";
  import { MENU_ICONS, ROOM_ICONS } from "../../scripts/misc/icons";
  import { nearViewport } from "../../scripts/misc/lazy";
  import { tooltip } from "../../scripts/misc/tooltip";
  import { profile } from "../../scripts/misc/usermenu";
  import { clock, plainDates, whenLabel } from "../../scripts/misc/when";
  import { lightbox } from "../../scripts/stores/lightbox";
  import { fluid } from "../auth/motion";
  import { SETTINGS_ICONS } from "../settings/icons";
  import Icon from "../ui/Icon.svelte";
  import Skeleton from "../ui/Skeleton.svelte";
  import SortPill from "../ui/SortPill.svelte";
  import MessageMedia from "./media/MessageMedia.svelte";
  import CodeViewer from "./media/CodeViewer.svelte";
  import FileDetailsForm from "./FileDetailsForm.svelte";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import Button from "../ui/Button.svelte";
  import { openEntityMenu } from "../../scripts/misc/entitymenu.svelte";
  import { detailsOf, sameDetails, type FileDetails } from "../../scripts/misc/library";
  import { getMediaBlob } from "../../scripts/matrix/utilities/media";

  type Kind = "all" | "files" | "images" | "videos" | "audio";
  type Sort = "date" | "name" | "size";

  let {
    items,
    more,
    onmore,
    senderOf,
    oncontext,
    pending = [],
    oncancel,
    onretry,
    canUpload,
    onupload,
    canEdit,
    onedit,
    canDelete,
    ondelete,
  }: {
    items: T[];
    more: boolean;
    onmore: () => void;
    senderOf: (userId: string) => { name: string; avatar?: string };
    oncontext: (event: MouseEvent, item: T) => void;
    pending?: PendingFile[];
    oncancel: (id: number) => void;
    onretry: (id: number) => void;
    canUpload: boolean;
    onupload: (files: File[], details: FileDetails[]) => void;
    canEdit: (item: T) => boolean;
    onedit: (item: T, details: FileDetails) => Promise<unknown>;
    canDelete: (item: T) => boolean;
    ondelete: (item: T, event: MouseEvent) => void;
  } = $props();

  const text = (key: string) => getLocalisedText(undefined, "library", key) as string;

  const KINDS: Kind[] = ["all", "files", "images", "videos", "audio"];
  const SORTS: Sort[] = ["date", "name", "size"];
  const MSGTYPES: Record<string, Kind> = { "m.file": "files", "m.image": "images", "m.video": "videos", "m.audio": "audio" };
  const PREVIEWABLE: Kind[] = ["images", "videos"];
  const TEXTUAL = /^(text\/|application\/(json|xml|javascript|x-sh|x-yaml|toml))/;
  const TEXT_LIMIT = 1_000_000;
  const pdfs = typeof navigator !== "undefined" && navigator.pdfViewerEnabled;

  let kind = $state<Kind>("all");
  let sort = $state<Sort>("date");
  let ascending = $state(false);
  let query = $state("");
  let reading = $state<{ item: T; source: string; language: string; html: string | null } | null>(null);
  let chooser: HTMLInputElement | undefined = $state();

  let staged = $state<{ id: number; file: File; details: FileDetails }[]>([]);
  let editing = $state<{ item: T; details: FileDetails; original: FileDetails } | null>(null);
  let saving = $state(false);
  let next = 0;

  export const stage = (picked: File[]) => (staged = [...staged, ...picked.map((file) => ({ id: ++next, file, details: { name: sanitiseFilename(file.name), tags: [], note: "" } }))]);

  const choose = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    input.files?.length && stage([...input.files]);
    input.value = "";
  };

  const send = () => (onupload(staged.map((entry) => entry.file), staged.map((entry) => entry.details)), (staged = []));
  const unstage = (id: number) => (staged = staged.filter((entry) => entry.id !== id));

  const actions = (event: MouseEvent, item: T) => {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openEntityMenu(
      [
        ...(canEdit(item) ? [{ id: "file-details", label: text("details_title"), icon: MENU_ICONS.edit, run: () => edit(item) }] : []),
        { id: "file-save", label: text("download").replace("{name}", nameOf(item)), icon: MENU_ICONS.save, run: () => save(item) },
        ...(canDelete(item) ? [{ id: "file-delete", label: text("delete"), icon: MENU_ICONS.delete, danger: true, separated: true, run: () => ondelete(item, event) }] : []),
      ],
      box.right,
      box.bottom + 4,
      "end",
    );
  };

  export const edit = (item: T) => {
    const details = detailsOf(item.content);
    editing = { item, details: { ...details, tags: [...details.tags] }, original: details };
  };

  const saveEdit = () => {
    const current = editing;
    if (!current || saving) return;
    if (sameDetails(current.details, current.original)) return void (editing = null);
    saving = true;
    onedit(current.item, current.details)
      .then(() => (editing = null))
      .finally(() => (saving = false));
  };

  const nameOf = ({ content }: { content: Record<string, any> }) => sanitiseFilename(content.filename ?? content.body);
  const sizeOf = ({ content }: { content: Record<string, any> }) => Number(content.info?.size) || 0;
  const extensionOf = (item: { content: Record<string, any> }) => (/\.([a-z0-9]{1,5})$/i.exec(nameOf(item))?.[1] ?? item.content.info?.mimetype?.split("/")[1]?.slice(0, 4) ?? "").toUpperCase();
  const hueOf = (label: string) => [...label].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 360, 7);
  const sourceOf = (item: T): MediaSource => ({ url: isMxc(item.content.url) ? item.content.url : undefined, file: isMxc(item.content.file?.url) ? item.content.file : undefined });

  const ORDER: Record<Sort, (a: T, b: T) => number> = {
    date: (a, b) => a.ts - b.ts,
    name: (a, b) => nameOf(b).localeCompare(nameOf(a), undefined, { numeric: true, sensitivity: "base" }),
    size: (a, b) => sizeOf(a) - sizeOf(b) || a.ts - b.ts,
  };

  const files = $derived(items.filter((item) => MSGTYPES[item.content.msgtype]));
  const needle = $derived(query.trim().toLocaleLowerCase());
  const shown = $derived(
    files
      .filter((item) => (kind === "all" || MSGTYPES[item.content.msgtype] === kind) && (!needle || [nameOf(item), senderOf(item.sender).name, ...detailsOf(item.content).tags.map((tag) => `#${tag}`), detailsOf(item.content).note].some((field) => field.toLocaleLowerCase().includes(needle.startsWith("#") ? needle : needle.replace(/^#/, "")))))
      .toSorted((a, b) => (ascending ? 1 : -1) * ORDER[sort](a, b)),
  );

  const textual = (item: T) => TEXTUAL.test(String(item.content.info?.mimetype ?? "")) && sizeOf(item) <= TEXT_LIMIT;

  const read = async (item: T) => {
    const source = await getMediaBlob(sourceOf(item), "text/plain").then((blob) => blob.text());
    const language = extensionOf(item).toLowerCase();
    reading = { item, source, language, html: null };
    const html = await import("../../scripts/misc/highlight").then(({ highlightCode }) => highlightCode(source, language)).catch(() => null);
    reading?.source === source && html && (reading = { ...reading, html });
  };

  const open = (item: T) =>
    PREVIEWABLE.includes(MSGTYPES[item.content.msgtype]) || (item.content.info?.mimetype === "application/pdf" && pdfs)
      ? lightbox.set({ source: sourceOf(item), mimetype: String(item.content.info?.mimetype ?? ""), name: nameOf(item), w: item.content.info?.w, h: item.content.info?.h })
      : textual(item)
        ? void read(item).catch(() => save(item))
        : save(item);

  const uploading = $derived(pending.filter((upload) => !needle || nameOf(upload).toLocaleLowerCase().includes(needle)));

  const save = (item: T) => void downloadMedia(sourceOf(item), nameOf(item)).catch(() => undefined);
</script>

{#if editing}
  <ConfirmDialog title={text("details_title")} cancelLabel={text("cancel_edit")} tone="primary" busy={saving} onclose={() => (editing = null)}>
    <FileDetailsForm bind:details={editing.details} />
    {#snippet actions()}<Button variant="primary" loading={saving} disabled={!editing?.details.name.trim()} onclick={saveEdit}>{text("details_save")}</Button>{/snippet}
  </ConfirmDialog>
{/if}

{#if reading}
  <CodeViewer source={reading.source} language={reading.language} html={reading.html} onclose={() => (reading = null)} ondownload={() => reading && save(reading.item)} />
{/if}

{#snippet badge(type: Kind, label: string)}
  <span class="badge row centre" style:--hue={hueOf(label || type)}>
    <Icon d={type === "videos" ? MENU_ICONS.play : type === "audio" ? MENU_ICONS.volume : MENU_ICONS.article} size={18} />
    {#if label}<span class="ext" class:long={label.length > 4}>{label}</span>{/if}
  </span>
{/snippet}

<div class="library">
  <div class="scroller edge-fade">
    <div class="column col gap-sm">
      <div class="toolbar row align-centre gap-sm">
        {#if canUpload}
          <input bind:this={chooser} type="file" multiple hidden onchange={choose} />
          <button type="button" class="upload ghost press row-nw align-centre gap-sm" aria-label={text("upload")} onclick={() => chooser?.click()}><Icon d={MENU_ICONS.add} size={18} /><span class="label">{text("upload")}</span></button>
        {/if}
        <label class="search row-nw align-centre gap-sm">
          <Icon d={SETTINGS_ICONS.search} size={18} />
          <input class="flex-max min-0" type="search" placeholder={text("search")} aria-label={text("search")} bind:value={query} />
        </label>
        <SortPill options={SORTS} bind:sort bind:ascending floating={false} label={text("sort")} labelOf={text} directionLabel={(up) => text(up ? "ascending" : "descending")} />
      </div>
      <div class="kinds row">
        <SortPill options={KINDS} bind:sort={kind} floating={false} scrolling label={text("kind")} labelOf={text} />
      </div>

      {#if staged.length}
        <section class="staging col" transition:haze={{ blur: 6, scale: 0.98, duration: 280 }}>
          <header class="staging-head row-nw align-centre gap-sm">
            <span class="col min-0 flex-max">
              <span class="bold strong row-nw align-centre gap-xs">{text("ready")}<span class="count xs bold">{staged.length}</span></span>
              <span class="xs faint truncate">{text("ready_hint")}</span>
            </span>
          </header>
          <ul class="staged-list col">
            {#each staged as entry (entry.id)}
              {@const type = entry.file.type.startsWith("video/") ? "videos" : entry.file.type.startsWith("audio/") ? "audio" : entry.file.type.startsWith("image/") ? "images" : "files"}
              {@const ext = (/\.([a-z0-9]{1,10})$/i.exec(entry.file.name)?.[1] ?? "").toUpperCase()}
              <li class="staged row-nw" animate:flip={{ duration: fluid(320) }} in:haze={{ blur: 6, scale: 0.98 }} out:haze={{ blur: 6, scale: 0.98 }}>
                {@render badge(type, ext)}
                <FileDetailsForm bind:details={entry.details} meta={[formatBytes(entry.file.size), ext].filter(Boolean).join(" · ")} />
                <button type="button" class="unstage ghost press row centre" aria-label={text("unstage")} use:tooltip={text("unstage")} onclick={() => unstage(entry.id)}><Icon d={MENU_ICONS.close} size={16} /></button>
              </li>
            {/each}
          </ul>
          <footer class="staging-actions row-nw align-centre gap-sm">
            <Button variant="quiet" onclick={() => (staged = [])}>{text("cancel_all")}</Button>
            <Button variant="primary" onclick={send}><span class="row-nw align-centre gap-xs"><Icon d={MENU_ICONS.upload} size={16} />{text("upload_action")}</span></Button>
          </footer>
        </section>
      {/if}

      {#if uploading.length}
        <ul class="files col">
          {#each uploading as upload (upload.id)}
            {@const type = MSGTYPES[upload.content.msgtype] ?? "files"}
            <li animate:flip={{ duration: fluid(320) }} in:haze={{ blur: 6, scale: 0.98 }} out:haze={{ blur: 6, scale: 0.98 }}>
              <div class="file pending row-nw align-centre gap-md" class:failed={upload.failed} style:--progress={upload.progress ?? 0}>
                {#if upload.preview && type === "images"}
                  <span class="badge"><img src={upload.preview} alt="" draggable="false" /></span>
                {:else}
                  {@render badge(type, extensionOf(upload))}
                {/if}
                <span class="col min-0 flex-max gap-xs">
                  <span class="name sm bold truncate">{nameOf(upload)}</span>
                  <span class="meta row-nw align-centre gap-sm xs faint min-0">
                    {#if sizeOf(upload)}<span class="flex-none">{formatBytes(sizeOf(upload))}</span><span>·</span>{/if}
                    <span class="truncate" class:danger={upload.failed}>{upload.failed ? text("upload_failed") : text("uploading").replace("{percent}", String(Math.round((upload.progress ?? 0) * 100)))}</span>
                  </span>
                  <span class="track" aria-hidden="true"><span class="fill"></span></span>
                </span>
                {#if upload.failed}
                  <button type="button" class="save shown ghost press row centre" aria-label={text("retry")} use:tooltip={text("retry")} onclick={() => onretry(upload.id)}>
                    <Icon d={MENU_ICONS.retry} size={18} />
                  </button>
                {/if}
                <button type="button" class="save shown ghost press row centre" aria-label={text("cancel")} use:tooltip={text("cancel")} onclick={() => oncancel(upload.id)}>
                  <Icon d={MENU_ICONS.close} size={18} />
                </button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}

      {#if shown.length}
        <ul class="files col">
          {#each shown as item (item.id)}
            {@const sender = senderOf(item.sender)}
            {@const type = MSGTYPES[item.content.msgtype]}
            {@const label = extensionOf(item)}
            <li animate:flip={{ duration: fluid(320) }} in:haze={{ blur: 6, scale: 0.98 }}>
              <div class="file row-nw align-centre gap-md" class:sending={item.status === "sending"} class:failed={item.status === "failed"} role="button" tabindex="0" aria-label={text("open").replace("{name}", nameOf(item))} oncontextmenu={(event) => oncontext(event, item)} onclick={() => open(item)} onkeydown={(event) => event.key === "Enter" && event.target === event.currentTarget && open(item)}>
                {#if type === "images"}
                  <span class="badge"><MessageMedia content={item.content} sender={sender.name} ts={item.ts} tile onopen={() => open(item)} /></span>
                {:else}
                  {@render badge(type, label)}
                {/if}
                <span class="col min-0 flex-max gap-xs">
                  <span class="name sm bold truncate">{nameOf(item)}</span>
                  {#if detailsOf(item.content).note}<span class="note xs muted truncate">{detailsOf(item.content).note}</span>{/if}
                  {#if detailsOf(item.content).tags.length}
                    <span class="chips row-nw gap-xs min-0">
                      {#each detailsOf(item.content).tags as tag (tag)}<button type="button" class="tag xs bold ghost press" onclick={(event) => (event.stopPropagation(), (query = `#${tag}`))}>#{tag}</button>{/each}
                    </span>
                  {/if}
                  <span class="meta row-nw align-centre gap-sm xs faint min-0">
                    {#if sizeOf(item)}<span class="flex-none">{formatBytes(sizeOf(item))}</span><span>·</span>{/if}
                    <button type="button" class="who truncate ghost" use:profile={{ userId: item.sender }}>{sender.name}</button>
                    <span>·</span>
                    <span class="flex-none">{whenLabel(item.ts, $plainDates, $clock)}</span>
                  </span>
                </span>
                <span class="tools row-nw align-centre">
                {#if canEdit(item)}
                  <button type="button" class="save ghost press row centre" aria-label={text("details_title")} use:tooltip={text("details_title")} onclick={(event) => (event.stopPropagation(), edit(item))}>
                    <Icon d={MENU_ICONS.edit} size={18} />
                  </button>
                {/if}
                <button type="button" class="save ghost press row centre" aria-label={text("download").replace("{name}", nameOf(item))} use:tooltip={text("download").replace("{name}", nameOf(item))} onclick={(event) => (event.stopPropagation(), save(item))}>
                  <Icon d={MENU_ICONS.save} size={18} />
                </button>
                <button type="button" class="save more-tool ghost press row centre" aria-label={text("actions")} aria-haspopup="menu" onclick={(event) => (event.stopPropagation(), actions(event, item))}>
                  <Icon d={ROOM_ICONS.more} size={18} />
                </button>
                {#if canDelete(item)}
                  <button type="button" class="save danger-tool ghost press row centre" aria-label={text("delete")} use:tooltip={text("delete")} onclick={(event) => (event.stopPropagation(), ondelete(item, event))}>
                    <Icon d={MENU_ICONS.delete} size={18} />
                  </button>
                {/if}
                </span>
              </div>
            </li>
          {/each}
        </ul>
      {:else if more}
        {#key items.length}<span class="sentinel" use:nearViewport={onmore}></span>{/key}
        <Skeleton kind="posts" count={5} />
      {:else if !uploading.length}
        <div class="empty col centre gap-sm" in:haze>
          <span class="glyph row centre"><Icon d={ROOM_ICONS.library} size={28} /></span>
          <p class="lg bold">{needle ? text("no_match").replace("{query}", query.trim()) : text("empty_title")}</p>
          {#if !needle}<p class="sm muted">{text("empty_body")}</p>{/if}
        </div>
      {/if}
      {#if more && shown.length}
        {#key items.length}<span class="sentinel" use:nearViewport={onmore}></span>{/key}
      {/if}
    </div>
  </div>
</div>

<style>
  .staging {
    gap: var(--azure-spacing-lg);
    padding: var(--azure-spacing-lg);
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-surface);
  }

  .staging-head {
    flex-wrap: wrap;
    row-gap: var(--azure-spacing-sm);
  }

  .staging-actions {
    justify-content: flex-end;
  }

  .count {
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: var(--azure-radius-pill);
    display: inline-grid;
    place-items: center;
    color: var(--colours-accent);
    background-color: var(--colours-accent-faint);
  }

  .staged-list {
    gap: var(--azure-spacing-sm);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .staged {
    position: relative;
    align-items: flex-start;
    gap: var(--azure-spacing-md);
    padding: var(--azure-spacing-md);
    border-radius: var(--azure-radius-lg);
    background-color: var(--colours-background);
  }

  .staged :global(.details) {
    flex: 1;
    padding-top: 2px;
  }

  .unstage {
    flex: none;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    color: var(--colours-text-muted);
    transition:
      color 200ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .unstage:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  .note {
    max-width: 100%;
  }

  .chips {
    overflow: hidden;
  }

  .tag {
    flex: none;
    height: 20px;
    padding: 0 8px;
    border-radius: var(--azure-radius-pill);
    color: var(--colours-accent);
    background-color: var(--colours-accent-faint);
    transition: background-color 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .tag:hover {
    background-color: color-mix(in oklab, var(--colours-accent) 28%, transparent);
  }

  .library {
    position: relative;
    display: grid;
    min-height: 0;
    container-type: inline-size;
  }

  .scroller {
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }

  .column {
    width: min(100%, 760px);
    margin: 0 auto;
    padding: var(--azure-spacing-lg) var(--azure-spacing-md) calc(var(--azure-spacing-xl) * 4);
  }

  .search {
    flex: 1 1 240px;
    height: 40px;
    padding: 0 var(--azure-spacing-md);
    border-radius: var(--azure-radius-lg);
    border: 1px solid color-mix(in oklab, white 6%, transparent);
    background-color: var(--colours-surface);
    color: var(--colours-text-muted);
    cursor: text;
  }

  .search input {
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    background: none;
    color: var(--colours-text-strong);
    font: inherit;
    font-size: var(--text-md);
  }

  .search input::-webkit-search-cancel-button {
    display: none;
  }

  .upload {
    flex: none;
    height: 40px;
    padding: 0 var(--azure-spacing-lg) 0 var(--azure-spacing-md);
    font: inherit;
    font-size: var(--text-md);
    border-radius: var(--azure-radius-pill);
    border: 1px solid color-mix(in oklab, var(--colours-accent) 45%, transparent);
    color: var(--colours-accent);
    transition: background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .upload:hover {
    background-color: color-mix(in oklab, var(--colours-accent) 12%, transparent);
  }

  .kinds :global(.overlay) {
    flex: 1;
  }

  .files {
    margin: 0;
    padding: 0;
    list-style: none;
    gap: 2px;
  }

  .file {
    padding: var(--azure-spacing-sm) var(--azure-spacing-md);
    border-radius: var(--azure-radius-lg);
    cursor: pointer;
    outline: none;
    transition: background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .file:is(:hover, :focus-visible) {
    background-color: var(--colours-surface);
  }

  .file.sending {
    opacity: 0.6;
  }

  .file.failed {
    opacity: 0.5;
  }

  .badge {
    position: relative;
    flex: none;
    width: 44px;
    height: 44px;
    overflow: clip;
    border-radius: var(--azure-radius-md);
    background-color: oklch(0.36 0.07 var(--hue, 260));
    color: oklch(0.86 0.09 var(--hue, 260));
  }

  .badge img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .badge :global(.frame) {
    width: 100%;
    height: 100%;
  }

  .ext {
    position: absolute;
    bottom: 3px;
    font-size: 8px;
    font-weight: 800;
    letter-spacing: 0.04em;
  }

  .ext.long {
    font-size: 7px;
    letter-spacing: 0;
  }

  .badge:has(.ext) :global(svg) {
    translate: 0 -5px;
  }

  .name {
    color: var(--colours-text-strong);
  }

  .who {
    min-width: 4ch;
    padding: 0;
    color: inherit;
    text-align: left;
  }

  .who:hover {
    color: var(--colours-text-strong);
    text-decoration: underline;
  }

  .flex-none {
    flex: none;
  }

  .more-tool {
    display: none;
  }

  .tools {
    flex: none;
    gap: 2px;
    margin-right: -6px;
  }

  .tools .save.danger-tool:hover {
    color: var(--colours-danger);
  }

  .save {
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: var(--azure-radius-pill);
    color: var(--colours-text-muted);
    opacity: 0;
    transition:
      opacity 240ms cubic-bezier(0.32, 0.72, 0, 1),
      color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .file:is(:hover, :focus-within) .save,
  .save.shown {
    opacity: 1;
  }

  .save:hover {
    color: var(--colours-text-strong);
    background-color: var(--colours-surface-hover);
  }

  .file.pending {
    cursor: default;
  }

  .track {
    height: 3px;
    margin-top: 2px;
    overflow: clip;
    border-radius: var(--azure-radius-pill);
    background-color: var(--colours-surface-hover);
  }

  .fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background-color: var(--colours-accent);
    transform: scaleX(var(--progress));
    transform-origin: left;
    transition: transform 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .failed .fill {
    background-color: var(--colours-danger);
  }

  .danger {
    color: var(--colours-danger);
  }

  .empty {
    padding: calc(var(--azure-spacing-xl) * 3) var(--azure-spacing-lg);
    text-align: center;
  }

  .empty p {
    margin: 0;
  }

  .glyph {
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background-color: var(--colours-surface);
    color: var(--colours-text-muted);
  }

  .sentinel {
    display: block;
    height: 1px;
  }

  @media (pointer: coarse) {
    .save {
      opacity: 1;
    }
  }

  @container (max-width: 480px) {
    .staging-actions > :global(.button) {
      flex: 1;
      justify-content: center;
    }

    .tools > .save:not(.more-tool) {
      display: none;
    }

    .tools > .more-tool {
      display: grid;
      opacity: 1;
    }
  }

  @container (max-width: 600px) {
    .toolbar {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
    }

    .toolbar > :global(*) {
      min-width: 0;
    }

    .toolbar > :global(.overlay) {
      grid-column: 1 / -1;
    }

    .toolbar :global(:is(.sorter, .modes)) {
      flex: 1;
    }

    .toolbar :global(:is(.sorter, .modes)) {
      min-width: 0;
    }

    .toolbar :global(.modes) {
      grid-auto-columns: minmax(0, 1fr);
    }

    .toolbar :global(.mode) {
      min-width: 0;
      padding-inline: 4px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  @container (max-width: 360px) {
    .upload {
      width: 40px;
      padding: 0;
      justify-content: center;
    }

    .upload .label {
      display: none;
    }
  }
</style>
