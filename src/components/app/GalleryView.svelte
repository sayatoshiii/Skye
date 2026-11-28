<script lang="ts" generics="T extends { id: string; content: Record<string, any>; sender: string; ts: number }">
  import type { Snippet } from "svelte";
  import { flip } from "svelte/animate";
  import GalleryViewer from "./GalleryViewer.svelte";
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { fold, haze, pop } from "../../scripts/misc/haze";
  import { confetti, glyphsOf } from "../../scripts/misc/confetti";
  import { nearViewport } from "../../scripts/misc/lazy";
  import { profile } from "../../scripts/misc/usermenu";
  import { clock, plainDates, whenLabel } from "../../scripts/misc/when";
  import { sanitiseFilename } from "../../scripts/matrix/utilities/attachments";
  import Avatar from "../ui/Avatar.svelte";
  import ReactionKey from "../ui/ReactionKey.svelte";
  import RollCount from "../ui/RollCount.svelte";
  import SortPill from "../ui/SortPill.svelte";
  import Skeleton from "../ui/Skeleton.svelte";
  import { MENU_ICONS, ROOM_ICONS } from "../../scripts/misc/icons";
  import { openEntityMenu } from "../../scripts/misc/entitymenu.svelte";
  import type { MenuItem } from "./MessageMenu.svelte";
  import { fluid } from "../auth/motion";
  import Icon from "../ui/Icon.svelte";
  import MessageMedia from "./media/MessageMedia.svelte";
  import GifTile from "./media/GifTile.svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { gifboxOf, type Gifbox } from "../../scripts/settings/gifs";

  type Sort = "date" | "popular";

  let {
    items,
    more,
    onmore,
    senderOf,
    scoreOf,
    topOf,
    likeOf,
    onreact,
    oncontext,
    reactions,
    replies,
  }: {
    items: T[];
    more: boolean;
    onmore: () => void;
    senderOf: (userId: string) => { name: string; avatar?: string };
    scoreOf: (item: T) => number;
    topOf: (item: T) => { key: string; label: string; count: number; own: boolean };
    likeOf: (item: T) => { count: number; own: boolean };
    onreact: (item: T, key?: string) => void;
    oncontext: (event: MouseEvent, item: T) => void;
    reactions: Snippet<[T]>;
    replies: Snippet<[T]>;
  } = $props();

  const SORTS: Sort[] = ["date", "popular"];

  const react = (event: MouseEvent, item: T, key: string, own: boolean) => (own || confetti(event.currentTarget as Element, { glyphs: glyphsOf(key) }), onreact(item, key));

  let sort = $state<Sort>("date");
  let ascending = $state(false);
  let viewing = $state<number | null>(null);

  const text = (key: string) => getLocalisedText(undefined, "gallery", key) as string;

  const VISUAL = ["m.image", "m.video"];

  export const open = (id: string) => (viewing = Math.max(0, shown.findIndex((item) => item.id === id)));

  const ORDER: Record<Sort, (a: T, b: T) => number> = {
    date: (a, b) => a.ts - b.ts,
    popular: (a, b) => scoreOf(a) - scoreOf(b) || a.ts - b.ts,
  };

  const shown = $derived(items.filter((item) => VISUAL.includes(item.content.msgtype) || !!gifboxOf(item.content)).toSorted((a, b) => (ascending ? 1 : -1) * ORDER[sort](a, b)));

  const GAP = 4;
  const SLACK = 0.5;

  let width = $state(0);
  let height = $state(0);

  const measure = (node: HTMLElement) => {
    const observer = new ResizeObserver(([entry]) => (height = entry.contentRect.height));
    observer.observe(node);
    return () => observer.disconnect();
  };

  const VIEW_KEY = "skye:gallery-view";

  type View = { perRow: number; size: number; captions: boolean };

  const stored = (): View => ({ perRow: 0, size: 240, captions: false, ...JSON.parse((typeof localStorage !== "undefined" && localStorage.getItem(VIEW_KEY)) || "{}") });

  let view = $state<View>(stored());

  $effect(() => localStorage.setItem(VIEW_KEY, JSON.stringify(view)));

  const viewItems = (): MenuItem[] => [
    { id: "per-row", label: text("per_row"), icon: MENU_ICONS.select, slider: { value: view.perRow, min: 0, max: 8, step: 1, format: (value) => (value ? String(value) : text("auto")), input: (value) => (view.perRow = value) }, run: () => undefined },
    { id: "size", label: text("size"), icon: MENU_ICONS.image, slider: { value: view.size, min: 120, max: 480, step: 20, format: (value) => `${value}px`, input: (value) => (view.size = value) }, run: () => undefined },
    { id: "captions", label: text("captions"), icon: MENU_ICONS.info, selected: view.captions, separated: true, run: () => (view.captions = !view.captions) },
  ];

  const openView = (event: MouseEvent) => {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openEntityMenu(viewItems(), box.right, box.bottom + 8, "end");
  };

  const boxes = new SvelteMap<string, Gifbox>();

  const sizeOf = ({ content }: T) => {
    const box = boxes.get(gifboxOf(content) ?? "");
    return box ? box.w / box.h : Number(content.info?.w) / Number(content.info?.h);
  };

  const ratioOf = (item: T) => Math.min(3, Math.max(1 / 3, sizeOf(item) || 1));

  const nameOf = ({ content }: T) => {
    const link = gifboxOf(content);
    return link ? (boxes.get(link)?.title ?? "GIF") : sanitiseFilename(content.filename ?? content.body ?? "");
  };

  const layout = $derived.by(() => {
    const target = Math.min(view.size, Math.max(100, width / 2));
    const cap = view.perRow || Infinity;
    const rows: { items: T[]; ratio: number }[] = [];
    shown.forEach((item) => {
      const row = rows.at(-1);
      const full = !row || row.items.length >= cap || row.ratio * target + (row.items.length - 1) * GAP >= width;
      full ? rows.push({ items: [item], ratio: ratioOf(item) }) : (row.items.push(item), (row.ratio += ratioOf(item)));
    });
    const tail = rows.at(-1);
    rows.length > 1 && tail && rows.at(-2)!.items.length + tail.items.length <= cap && (width - (tail.items.length - 1) * GAP) / tail.ratio > target * 1.6 && rows.pop() && (rows.at(-1)!.items.push(...tail.items), (rows.at(-1)!.ratio += tail.ratio));
    const fit = (list: typeof rows) => list.map((row) => ({ ...row, height: (width - SLACK - (row.items.length - 1) * GAP) / row.ratio }));
    const span = (list: ReturnType<typeof fit>) => list.reduce((sum, row) => sum + row.height, 0) + (list.length - 1) * GAP;
    const split = (count: number) => {
      const share = shown.reduce((sum, item) => sum + ratioOf(item), 0) / count;
      let before = 0;
      return shown.reduce<typeof rows>((list, item, index) => {
        const slot = Math.min(index, count - 1, Math.max(count - (shown.length - index), Math.floor((before + ratioOf(item) / 2) / share)));
        before += ratioOf(item);
        list[slot] = list[slot] ? { items: [...list[slot].items, item], ratio: list[slot].ratio + ratioOf(item) } : { items: [item], ratio: ratioOf(item) };
        return list;
      }, []).filter(Boolean);
    };
    const natural = fit(rows);
    const fitted =
      span(natural) >= height
        ? natural
        : Array.from({ length: shown.length }, (_, index) => fit(split(index + 1)))
            .filter((option) => option.every((row) => row.items.length <= cap))
            .reduce((best, option) => (Math.abs(Math.log((height) / span(option))) < Math.abs(Math.log((height) / span(best))) ? option : best), natural);
    const total = fitted.reduce((sum, row) => sum + row.height, 0);
    const stretch = Math.max(1, (height - 1 - (fitted.length - 1) * GAP) / total || 1);
    const sized = fitted.map((row) => ({ ...row, height: row.height * stretch }));
    const last = sized.length - 1;
    return new Map(
      sized.flatMap((row, index) =>
        row.items.map((item, position) => {
          const first = !position;
          const end = position === row.items.length - 1;
          return [item.id, { w: (ratioOf(item) / row.ratio) * (width - SLACK - (row.items.length - 1) * GAP), h: row.height, tl: +(!index && first), tr: +(!index && end), bl: +(index === last && first), br: +(index === last && end) }] as const;
        }),
      ),
    );
  });
</script>

{#if viewing !== null}
  <GalleryViewer items={shown} bind:index={viewing} {senderOf} {nameOf} {oncontext} {reactions} {replies} {likeOf} onlike={(item) => onreact(item)} onclose={() => (viewing = null)} />
{/if}

<div class="gallery flex-max min-0" class:always={view.captions} {@attach measure}>
  {#if shown.length}
    <SortPill options={SORTS} bind:sort bind:ascending label={text("sort")} labelOf={text} directionLabel={(up) => text(up ? "ascending" : "descending")} viewLabel={text("view")} onview={openView} />
    <ol class="grid" bind:clientWidth={width}>
      {#each shown as item (item.id)}
        {@const box = layout.get(item.id)}
        {@const sender = senderOf(item.sender)}
        {@const top = topOf(item)}
        <li class="tile" class:corner={!!box?.tr} oncontextmenu={(event) => oncontext(event, item)} style:width="{box?.w ?? 0}px" style:height="{box?.h ?? 0}px" style:--tl={box?.tl ?? 0} style:--tr={box?.tr ?? 0} style:--bl={box?.bl ?? 0} style:--br={box?.br ?? 0} animate:flip={{ duration: 420, easing: fluid }} in:haze>
          {#if gifboxOf(item.content)}
            <GifTile url={gifboxOf(item.content)!} onresolve={(box) => boxes.set(gifboxOf(item.content)!, box)} onopen={() => (viewing = shown.indexOf(item))} />
          {:else}
            <MessageMedia content={item.content} sender={sender.name} ts={item.ts} tile onopen={() => (viewing = shown.indexOf(item))} />
          {/if}
          <button type="button" class="top row-nw align-centre ghost press" class:own={top.own} aria-pressed={top.own} aria-label={top.label} onclick={(event) => react(event, item, top.key, top.own)}>
            {#key top.own}<span class="face" in:pop={{ deflate: !top.own }}><ReactionKey key={top.key} label={top.label} /></span>{/key}{#if top.count}<span class="tally" transition:fold><RollCount value={top.count} /></span>{/if}
          </button>
          <div class="caption col gap-xs">
            <span class="row-nw align-centre gap-sm min-0">
              <button type="button" class="who row-nw align-centre gap-sm min-0 ghost" use:profile={{ userId: item.sender }}>
                <Avatar name={sender.name} url={sender.avatar} size="20px" radius="50%" />
                <span class="sm bold truncate">{sender.name}</span>
              </button>
              <span class="xs when">{whenLabel(item.ts, $plainDates, $clock)}</span>
            </span>
            <span class="xs truncate file">{nameOf(item)}</span>
          </div>
        </li>
      {/each}
    </ol>
  {:else if more}
    {#key items.length}<span class="sentinel" use:nearViewport={onmore}></span>{/key}
    <div class="loading"><Skeleton kind="tiles" count={5} /></div>
  {:else}
    <div class="empty col centre gap-sm" in:haze>
      <span class="glyph row centre"><Icon d={ROOM_ICONS.gallery} size={28} /></span>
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

<style>
  .gallery {
    position: relative;
    overflow-y: auto;
    scrollbar-gutter: stable;
    padding: var(--azure-spacing-md);
  }

  .grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .tile {
    --radius: var(--azure-radius-md);
    position: relative;
    flex: none;
    overflow: clip;
    border-radius: calc(var(--tl) * var(--radius)) calc(var(--tr) * var(--radius)) calc(var(--br) * var(--radius)) calc(var(--bl) * var(--radius));
    background-color: var(--colours-surface);
    transition: border-radius 420ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .caption {
    position: absolute;
    inset: auto 0 0;
    padding: var(--azure-spacing-lg) var(--azure-spacing-sm) var(--azure-spacing-sm);
    color: white;
    background: linear-gradient(transparent, rgb(0 0 0 / 0.72));
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.5);
    pointer-events: none;
    opacity: 0;
    translate: 0 6px;
    transition:
      opacity 240ms cubic-bezier(0.32, 0.72, 0, 1),
      translate 320ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .top {
    position: absolute;
    overflow: visible;
    top: var(--azure-spacing-sm);
    right: var(--azure-spacing-sm);
    height: 30px;
    padding: 0 10px;
    border-radius: var(--azure-radius-pill);
    border: 1px solid color-mix(in oklab, white 14%, transparent);
    font-size: 14px;
    font-weight: 700;
    color: white;
    background-color: rgb(0 0 0 / 0.38);
    backdrop-filter: blur(14px) saturate(1.5);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.25);
    opacity: 0;
    scale: 0.8;
    translate: 4px -4px;
    transform-origin: top right;
    transition:
      opacity 240ms cubic-bezier(0.32, 0.72, 0, 1),
      scale 420ms cubic-bezier(0.34, 1.56, 0.64, 1),
      translate 420ms cubic-bezier(0.34, 1.56, 0.64, 1),
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .corner .top {
    top: 52px;
  }

  .top:hover {
    background-color: rgb(0 0 0 / 0.55);
  }

  .top:active .face {
    scale: 0.85;
  }

  .face {
    display: inline-flex;
    line-height: 1;
    transition: scale 160ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .tally {
    display: inline-flex;
    box-sizing: border-box;
    padding-left: 13px;
    background: linear-gradient(color-mix(in oklab, white 22%, transparent), color-mix(in oklab, white 22%, transparent)) 6px 50% / 1px 1.1em no-repeat;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }

  .top.own {
    border-color: color-mix(in oklab, var(--colours-danger) 50%, transparent);
    background-color: color-mix(in oklab, var(--colours-danger) 28%, rgb(0 0 0 / 0.4));
  }

  .always .caption,
  .always .top {
    opacity: 1;
    scale: 1;
    translate: 0 0;
  }

  .tile:is(:hover, :focus-within) .top {
    opacity: 1;
    scale: 1;
    translate: 0 0;
  }

  .tile:is(:hover, :focus-within) .caption {
    opacity: 1;
    translate: 0 0;
  }

  @media (hover: none) {
    .top,
    .caption {
      opacity: 1;
      scale: 1;
      translate: 0 0;
    }
  }

  .who {
    padding: 0;
    color: inherit;
  }

  .always .who,
  .tile:is(:hover, :focus-within) .who {
    pointer-events: auto;
  }

  @media (hover: none) {
    .who {
      pointer-events: auto;
    }
  }

  .who:hover span {
    text-decoration: underline;
  }

  .when,
  .file {
    flex: none;
    opacity: 0.75;
  }

  .file {
    flex: initial;
  }

  .empty {
    height: 100%;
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

  .loading {
    position: absolute;
    inset: var(--azure-spacing-md);
  }

  .sentinel {
    display: block;
    height: 1px;
  }
</style>
