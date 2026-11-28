<script lang="ts">
  import { getLocalisedText } from "../../scripts/accessibility/language/translation";
  import { MENU_ICONS } from "../../scripts/misc/icons";
  import { inviteUser, MXID, searchUsers, type DirectoryUser } from "../../scripts/matrix/utilities/invite";
  import { toMatrixTo } from "../../scripts/matrix/utilities/links";
  import { joinedMembers, rooms, session } from "../../scripts/stores/matrix";
  import Avatar from "../ui/Avatar.svelte";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import Icon from "../ui/Icon.svelte";
  import Button from "../ui/Button.svelte";
  import MorphText from "../ui/MorphText.svelte";
  import { roll } from "../../scripts/misc/haze";
  import LoadingDots from "../ui/LoadingDots.svelte";

  let { roomId, roomName, onclose }: { roomId: string; roomName: string; onclose: () => void } = $props();

  type Status = "sending" | "sent" | "failed";

  const text = (key: string) => getLocalisedText(undefined, "invite", key) as string;

  let query = $state("");
  let found = $state<DirectoryUser[]>([]);
  let searching = $state(false);
  let status = $state<Record<string, Status>>({});
  let copied = $state(false);

  const term = $derived(query.trim());
  const members = $derived($joinedMembers[roomId as keyof typeof $joinedMembers] ?? {});
  const own = $derived($session?.userId);

  const suggested = $derived.by(() => {
    const seen = new Map<string, DirectoryUser & { score: number }>();
    Object.entries($joinedMembers).forEach(([id, list]) => {
      const weight = $rooms[id as keyof typeof $rooms]?.isDirect ? 10 : 1;
      Object.values(list ?? {}).forEach((member) => {
        if (member.membership !== "join" || member.userId === own || member.userId in members) return;
        const entry = seen.get(member.userId) ?? { userId: member.userId, name: member.displayName || member.userId, avatar: member.avatarUrl, score: 0 };
        entry.score += weight;
        seen.set(member.userId, entry);
      });
    });
    return [...seen.values()].toSorted((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 40);
  });

  const local = $derived(term ? suggested.filter((user) => `${user.name}\n${user.userId}`.toLowerCase().includes(term.toLowerCase())) : suggested);
  const typed = $derived(MXID.test(term) && ![...local, ...found].some((user) => user.userId === term) ? [{ userId: term, name: term } as DirectoryUser] : []);
  const results = $derived([...typed, ...local, ...found.filter((user) => user.userId !== own && !local.some((item) => item.userId === user.userId))]);

  const alias = $derived($rooms[roomId as keyof typeof $rooms]?.state["m.room.canonical_alias"]?.[""]?.content?.alias as string | undefined);
  const shareable = $derived(["public", "knock", "restricted", "knock_restricted"].includes($rooms[roomId as keyof typeof $rooms]?.state["m.room.join_rules"]?.[""]?.content?.join_rule));
  const link = $derived(toMatrixTo(alias || roomId, own ? [own.split(":").slice(1).join(":")] : []));

  $effect(() => {
    const active = $session;
    const value = term;
    if (!active || value.length < 2) return void ((found = []), (searching = false));
    const controller = new AbortController();
    searching = true;
    const timer = setTimeout(
      () =>
        searchUsers(active, value, controller.signal)
          .then((users) => (found = users))
          .catch(() => undefined)
          .finally(() => controller.signal.aborted || (searching = false)),
      350,
    );
    return () => (clearTimeout(timer), controller.abort());
  });

  const invite = (userId: string) =>
    $session &&
    status[userId] !== "sending" &&
    ((status[userId] = "sending"),
    inviteUser($session, roomId, userId)
      .then(() => (status[userId] = "sent"))
      .catch(() => (status[userId] = "failed")));

  const copy = () => navigator.clipboard.writeText(link).then(() => ((copied = true), setTimeout(() => (copied = false), 1600)));

  const focus = (node: HTMLInputElement) => void requestAnimationFrame(() => node.focus());

  const label = (user: DirectoryUser) => (user.userId in members ? text("member") : { sending: text("sending"), sent: text("sent"), failed: text("retry") }[status[user.userId]!] ?? text("invite"));
</script>

<ConfirmDialog title={text("title").replace("{room}", roomName)} cancelLabel={text("done")} tone="primary" {onclose}>
  <div class="invite col">
    <label class="search row-nw align-centre gap-sm">
      <input type="text" use:focus spellcheck="false" autocomplete="off" placeholder={text("search")} aria-label={text("search")} bind:value={query} />
      {#if searching}<LoadingDots />{:else}<Icon d={MENU_ICONS.browse} size={18} />{/if}
    </label>
    <ul class="results col">
      {#each results as user (user.userId)}
        {@const joined = user.userId in members}
        <li class="row-nw align-centre gap-md">
          <Avatar name={user.name} url={user.avatar} size="36px" radius="50%" />
          <span class="col min-0 flex-max">
            <span class="bold truncate strong">{user.name}</span>
            {#if user.name !== user.userId}<span class="xs faint truncate">{user.userId}</span>{/if}
          </span>
          <button type="button" class="send sm bold ghost press" class:sent={status[user.userId] === "sent"} class:failed={status[user.userId] === "failed"} disabled={joined || status[user.userId] === "sending" || status[user.userId] === "sent"} onclick={() => invite(user.userId)}>{label(user)}</button>
        </li>
      {:else}
        <li class="empty sm muted">{term.length < 2 ? text("hint") : searching ? text("searching") : text("none")}</li>
      {/each}
    </ul>
  </div>
  {#snippet footer()}
    {#if shareable}
    <footer class="share col gap-sm">
      <span class="bold strong">{text("link_title")}</span>
      <div class="link row-nw align-centre gap-sm">
        <input type="text" readonly value={link} aria-label={text("link_title")} onfocus={(event) => event.currentTarget.select()} />
        <Button variant="outline" class="copy" onclick={copy}>
          <span class="row-nw align-centre gap-xs">
            {#key copied}<span class="row centre" class:done={copied} in:roll={{ y: copied ? 8 : -8 }}><Icon d={copied ? MENU_ICONS.read : MENU_ICONS.copy} size={16} /></span>{/key}
            <MorphText text={text(copied ? "copied" : "copy")} />
          </span>
        </Button>
      </div>
      <span class="xs faint">{text("link_hint")}</span>
    </footer>
    {:else}
    <span class="spacer" aria-hidden="true"></span>
    {/if}
  {/snippet}
</ConfirmDialog>

<style>
  :global(.confirm:has(.invite)) {
    width: min(100%, 480px);
    padding-bottom: 0;
    overflow: hidden;
  }

  .invite {
    gap: var(--azure-spacing-md);
    min-height: 0;
  }

  .search {
    height: 40px;
    padding: 0 12px;
    border-radius: var(--azure-radius-md);
    color: var(--colours-text-muted);
    background-color: var(--colours-background);
  }

  .search input,
  .link input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: none;
    font: inherit;
    font-size: var(--composer-text, var(--text-md));
    color: var(--colours-text-strong);
    background: none;
  }

  .link input {
    mask-image: linear-gradient(to right, black calc(100% - 40px), transparent);
  }

  .link input:focus {
    mask-image: none;
  }

  .done {
    color: var(--colours-success);
  }

  .spacer {
    height: var(--azure-spacing-lg);
  }

  .results {
    gap: 2px;
    max-height: min(420px, 50vh);
    margin: 0 calc(-1 * var(--azure-spacing-sm));
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  .results li {
    padding: 8px var(--azure-spacing-sm);
    border-radius: var(--azure-radius-md);
    transition: background-color 200ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .results li:not(.empty):hover {
    background-color: var(--colours-surface-hover);
  }

  .empty {
    padding: var(--azure-spacing-md) var(--azure-spacing-sm);
  }

  .strong {
    color: var(--colours-text-strong);
  }

  .send {
    flex: none;
    min-width: 72px;
    height: 32px;
    padding: 0 14px;
    border-radius: var(--azure-radius-md);
    color: var(--colours-text-strong);
    background-color: var(--colours-surface);
    transition:
      background-color 240ms cubic-bezier(0.32, 0.72, 0, 1),
      color 240ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .send:hover:not(:disabled) {
    color: white;
    background-color: var(--colours-accent);
  }

  .send:disabled {
    color: var(--colours-text-faint);
    background: none;
  }

  .send.sent {
    color: var(--colours-success);
  }

  .send.failed {
    color: white;
    background-color: var(--colours-danger);
  }

  .share {
    margin: var(--azure-spacing-sm) calc(-1 * var(--azure-spacing-xl)) 0;
    padding: var(--azure-spacing-lg) var(--azure-spacing-xl) calc(var(--azure-spacing-lg) + env(safe-area-inset-bottom));
    background-color: var(--colours-background);
  }

  .link {
    height: 48px;
    padding: 0 6px 0 12px;
    border-radius: var(--azure-radius-md);
    background-color: var(--colours-foreground);
  }

</style>
