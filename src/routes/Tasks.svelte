<script lang="ts">
  import { homeSections, taskDate, taskTitle, threadOwner } from "../lib/home";
  import { messages } from "../lib/messages.svelte";
  import { models } from "../lib/models.svelte";
  import { projects } from "../lib/projects.svelte";
  import { route } from "../router";
  import { socket } from "../lib/socket.svelte";
  import { startTask, taskSettings } from "../lib/start-task";
  import { threads } from "../lib/threads.svelte";
  import { tools } from "../lib/tools.svelte";
  import type { ThreadInfo, ThreadSettings } from "../lib/types";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import Composer from "../lib/components/Composer.svelte";
  import ComposerOptions from "../lib/components/ComposerOptions.svelte";
  import FolderIcon from "../lib/components/FolderIcon.svelte";
  import ShimmerDot from "../lib/components/ShimmerDot.svelte";
  import TopBar from "../lib/components/TopBar.svelte";

  const PAGE = 30;

  const path = $derived(decodeURIComponent(route.params.path ?? ""));
  const owner = $derived(threadOwner({ id: "", cwd: path }, projects.list));
  const toolNames = $derived(
    owner.agent?.tools.map((name) =>
      tools.list.find((t) => t.name === name)?.displayName
        // Before the tool list loads: "mac:stripe" reads as "Stripe".
        ?? name.replace(/^mac:/, "").replace(/^\w/, (c) => c.toUpperCase())) ?? [],
  );

  let fetched = $state<ThreadInfo[]>([]);
  let cursor = $state<string | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let pickedSettings = $state<Partial<ThreadSettings>>({});
  let optionsOpen = $state(false);

  const settings = $derived(taskSettings(pickedSettings));
  /** Codex's full history for this folder, with live status from the threads Home already follows. */
  const tasks = $derived.by(() => {
    const live = new Map(threads.list.filter((t) => t.cwd === path).map((t) => [t.id, t]));
    const merged = new Map([...fetched.map((t) => [t.id, live.get(t.id) ?? t] as const), ...live]);
    return [...merged.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  });
  const sections = $derived(homeSections(tasks, messages.pendingRequests));

  async function load(from: string | null) {
    loading = true;
    try {
      const page = await socket.request<{ data?: ThreadInfo[]; nextCursor?: string | null }>("thread/list", {
        cwd: path,
        cursor: from,
        limit: PAGE,
        sortKey: "updated_at",
      });
      fetched = from ? [...fetched, ...(page.data ?? [])] : (page.data ?? []);
      cursor = page.nextCursor ?? null;
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't load tasks.";
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (socket.status === "connected" && path) void load(null);
  });

  async function send(text: string, images: string[]) {
    error = null;
    try {
      await startTask({ ...owner, path }, text, settings, images);
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't start the task.";
    }
  }
</script>

<svelte:head>
  <title>{owner.name} · Zane</title>
</svelte:head>

<div class="page">
  <TopBar back="/app" title={owner.name} subtitle={owner.project?.name ?? path}>
    {#snippet lead()}
      {#if owner.agent}<AgentGlyph name={owner.name} size={40} />{:else}<FolderIcon size={40} />{/if}
    {/snippet}
  </TopBar>

  {#if owner.agent}
    <div class="about">
      {#if owner.agent.job}<p class="job">{owner.agent.job}</p>{/if}
      <p class="muted">{toolNames.length ? `Tools: ${toolNames.join(", ")}` : "No tools"}</p>
    </div>
  {/if}

  <section>
    <h2>Tasks</h2>
    {#each tasks as task (task.id)}
      <a class="task" href="/thread/{task.id}">
        <span class="title">{taskTitle(task)}</span>
        {#if sections.waiting.some((row) => row.thread.id === task.id)}
          <span class="waiting">Waiting</span>
        {:else if sections.running.includes(task)}
          <ShimmerDot />
        {:else}
          <span class="muted date">{taskDate(task)}</span>
        {/if}
      </a>
    {:else}
      <p class="muted">{loading ? "Loading…" : "No tasks yet."}</p>
    {/each}
    {#if cursor}
      <button class="more" type="button" disabled={loading} onclick={() => load(cursor)}>
        {loading ? "Loading…" : "Show older"}
      </button>
    {/if}
  </section>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="composer">
    <Composer
      label="Start a task"
      placeholder={owner.agent ? `Ask ${owner.name}…` : `Start a task in ${owner.name}…`}
      ready={!!path && socket.status === "connected"}
      onSend={send}
      onOptions={() => (optionsOpen = true)}
    />
  </div>
</div>

<ComposerOptions
  open={optionsOpen}
  {settings}
  models={models.options}
  onChange={(update) => (pickedSettings = { ...pickedSettings, ...update })}
  onClose={() => (optionsOpen = false)}
/>

<style>
  .page {
    max-width: var(--app-max-width);
    min-height: 100vh;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 0 var(--space-md) var(--space-md);
    box-sizing: border-box;
  }

  .page > :global(header) {
    margin: 0 calc(-1 * var(--space-md));
  }

  p {
    margin: 0;
  }

  .about {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 0 var(--space-xs);
  }

  .job {
    font-size: var(--text-base);
    line-height: 21px;
  }

  .muted {
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 18px;
  }

  section {
    display: flex;
    flex-direction: column;
  }

  h2 {
    margin: 0;
    padding: 4px var(--space-xs);
    font-size: var(--text-lg);
    font-weight: 600;
  }

  section > .muted {
    padding: 8px var(--space-xs);
  }

  .task {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    padding: 6px var(--space-xs);
    box-sizing: border-box;
    color: var(--text);
    text-decoration: none;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-base);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .date {
    flex-shrink: 0;
  }

  .date::first-letter {
    text-transform: uppercase;
  }

  .waiting {
    flex-shrink: 0;
    color: var(--amber);
    font-size: var(--text-sm);
  }

  .more {
    align-self: flex-start;
    min-height: var(--touch);
    padding: 0 var(--space-xs);
    border: 0;
    background: none;
    color: var(--muted);
    font: inherit;
    font-size: var(--text-md);
    cursor: pointer;
  }

  .error {
    padding: var(--space-sm) var(--space-md);
    border-radius: var(--radius-lg);
    background: var(--red-surface);
    color: var(--red);
    font-size: var(--text-md);
  }

  .composer {
    position: sticky;
    bottom: 0;
    margin: auto calc(-1 * var(--space-md)) calc(-1 * var(--space-md));
    padding: var(--space-sm) 12px calc(var(--space-sm) + env(safe-area-inset-bottom));
    background: var(--bg);
  }
</style>
