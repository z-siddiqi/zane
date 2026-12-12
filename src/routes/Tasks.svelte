<script lang="ts">
  import { taskDate, taskOwner, taskTitle } from "../lib/home";
  import { models } from "../lib/models.svelte";
  import { projects } from "../lib/projects.svelte";
  import { route } from "../router";
  import { EVENTS } from "../../shared/api";
  import { describeRepeat, schedules, whenLabel, type ScheduleView } from "../lib/schedules";
  import { newTaskOptions } from "../lib/runtime-controls";
  import { socket } from "../lib/socket.svelte";
  import { tasks } from "../lib/tasks.svelte";
  import { tools } from "../lib/tools.svelte";
  import type { TaskOptions, TaskSummary } from "../lib/types";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import Composer from "../lib/components/Composer.svelte";
  import ComposerOptions from "../lib/components/ComposerOptions.svelte";
  import FolderIcon from "../lib/components/FolderIcon.svelte";
  import ScheduleSheet from "../lib/components/ScheduleSheet.svelte";
  import SwipeRow from "../lib/components/SwipeRow.svelte";
  import ShimmerDot from "../lib/components/ShimmerDot.svelte";
  import TopBar from "../lib/components/TopBar.svelte";

  const path = $derived(decodeURIComponent(route.params.path ?? ""));
  const owner = $derived(taskOwner({ cwd: path }, projects.list));
  const toolNames = $derived(
    owner.agent?.tools.map((name) =>
      tools.list.find((t) => t.name === name)?.displayName
        // Before the tool list loads: "mac:stripe" reads as "Stripe".
        ?? name.replace(/^mac:/, "").replace(/^\w/, (c) => c.toUpperCase())) ?? [],
  );

  let fetched = $state<TaskSummary[]>([]);
  let cursor = $state<string | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let picks = $state<Partial<TaskOptions>>({});
  let optionsOpen = $state(false);
  let scheduled = $state<ScheduleView[]>([]);
  /** The schedule being edited; null adds one. */
  let editing = $state<ScheduleView | null>(null);
  let sheetOpen = $state(false);

  const settings = $derived(newTaskOptions(picks, models.options, models.defaultModel));
  /** The folder's full history, with the latest state of tasks Home follows. */
  const list = $derived.by(() => {
    const live = new Map(tasks.list.filter((t) => t.cwd === path).map((t) => [t.id, t]));
    const merged = new Map([...fetched.map((t) => [t.id, live.get(t.id) ?? t] as const), ...live]);
    return [...merged.values()].filter((t) => !tasks.deleted.has(t.id)).sort((a, b) => b.updatedAt - a.updatedAt);
  });

  async function load(from: string | null) {
    loading = true;
    try {
      const page = await tasks.page(path, from);
      fetched = from ? [...fetched, ...page.tasks] : page.tasks;
      cursor = page.nextCursor;
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't load tasks.";
    } finally {
      loading = false;
    }
  }

  /** Tasks started by a schedule, by id. */
  const runs = $derived(new Set(scheduled.flatMap((s) => s.runs)));
  const lastRun = (schedule: ScheduleView) => list.find((t) => t.id === schedule.runs[0]);

  $effect(() => {
    if (socket.status === "connected" && path) void load(null);
  });

  async function loadSchedules() {
    try {
      scheduled = await schedules.list(path);
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't load schedules.";
    }
  }

  $effect(() => {
    if (socket.status !== "connected" || !owner.agent) return;
    void loadSchedules();
    return socket.onMessage((message) => {
      if (message.method === EVENTS.schedulesChanged && (message.params as { path?: string })?.path === path) void loadSchedules();
    });
  });

  function editSchedule(schedule: ScheduleView | null) {
    editing = schedule;
    sheetOpen = true;
  }

  async function send(text: string, images: string[]) {
    error = null;
    try {
      await tasks.start({ cwd: path, text, images, options: settings });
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

  {#if owner.agent}
    <section>
      <h2>Schedules</h2>
      {#each scheduled as schedule (schedule.id)}
        {@const waiting = lastRun(schedule)?.state === "waiting"}
        <button class={["schedule", { paused: schedule.paused }]} type="button" onclick={() => editSchedule(schedule)}>
          <span class="clock-tile">
            {@render clock()}
            {#if waiting}<span class="badge" role="img" aria-label="Last run waiting on you"></span>{/if}
          </span>
          <span class="lines">
            <span class="title">{schedule.name}</span>
            <span class="muted when">
              {describeRepeat(schedule.repeat)} · {schedule.paused ? "paused" : schedule.nextRunAt ? `next ${whenLabel(schedule.nextRunAt)}` : "never"}
            </span>
          </span>
        </button>
      {/each}
      <button class="add" type="button" onclick={() => editSchedule(null)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
        Add a schedule
      </button>
    </section>
  {/if}

  <section>
    <h2>Tasks</h2>
    {#each list as task (task.id)}
      <SwipeRow label={taskTitle(task)} onDelete={() => (tasks.confirming = task)}>
        <a class="task" href="/thread/{task.id}">
          {#if runs.has(task.id)}<span class="run-mark" role="img" aria-label="Scheduled run">{@render clock()}</span>{/if}
          <span class="title">{taskTitle(task)}</span>
          {#if task.state === "waiting"}
            <span class="waiting">Waiting</span>
          {:else if task.state === "working"}
            <ShimmerDot />
          {:else}
            <span class="muted date">{taskDate(task)}</span>
          {/if}
        </a>
      </SwipeRow>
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

{#snippet clock()}
  <svg class="clock" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
{/snippet}

<ScheduleSheet open={sheetOpen} {path} schedule={editing} onClose={() => (sheetOpen = false)} />

<ComposerOptions
  open={optionsOpen}
  {settings}
  models={models.options}
  onChange={(update) => (picks = { ...picks, ...update })}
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

  .schedule {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px var(--space-xs);
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .clock-tile {
    position: relative;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .clock {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .badge {
    position: absolute;
    top: -3px;
    right: -3px;
    width: 10px;
    height: 10px;
    border: 2px solid var(--bg);
    border-radius: var(--radius-full);
    background: var(--amber);
  }

  .lines {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .schedule .title {
    font-weight: 500;
    line-height: 20px;
  }

  .when {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .paused .title,
  .paused .clock-tile {
    color: var(--muted);
  }

  .add {
    align-self: flex-start;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--touch);
    padding: 0 var(--space-xs);
    border: 0;
    background: none;
    color: var(--muted);
    font: inherit;
    font-size: var(--text-md);
    cursor: pointer;
  }

  .add svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.2;
    stroke-linecap: round;
  }

  .run-mark {
    display: flex;
    flex-shrink: 0;
    margin-right: -4px;
    color: var(--muted);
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
    padding: var(--space-sm) 12px max(var(--space-sm), env(safe-area-inset-bottom));
    background: var(--bg);
  }
</style>
