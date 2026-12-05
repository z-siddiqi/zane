<script lang="ts">
  import { account } from "../lib/account.svelte";
  import { anchors } from "../lib/anchors.svelte";
  import { auth } from "../lib/auth.svelte";
  import { connectionManager } from "../lib/connection-manager.svelte";
  import { agentName, heatLevels, homeSections, requestSummary, taskTitle, weeklyLimit } from "../lib/home";
  import { messages } from "../lib/messages.svelte";
  import { models } from "../lib/models.svelte";
  import { normalizeSettings, turnParams } from "../lib/runtime-controls";
  import { socket } from "../lib/socket.svelte";
  import { threads } from "../lib/threads.svelte";
  import { worktrees } from "../lib/worktrees.svelte";
  import type { ThreadSettings } from "../lib/types";
  import AgentRow from "../lib/components/AgentRow.svelte";
  import Composer from "../lib/components/Composer.svelte";
  import ComposerOptions from "../lib/components/ComposerOptions.svelte";
  import MacCard from "../lib/components/MacCard.svelte";
  import ShimmerDot from "../lib/components/ShimmerDot.svelte";
  import WorktreeModal from "../lib/components/WorktreeModal.svelte";

  const WEEKS = 26;

  let project = $state("");
  let picked = $state<Partial<ThreadSettings>>({});
  let optionsOpen = $state(false);
  let repoPickerOpen = $state(false);
  let showDone = $state(false);
  let error = $state<string | null>(null);

  const sections = $derived(homeSections(threads.list, messages.pendingRequests));
  const macName = $derived(
    anchors.list[0]?.hostname.replace(/\.local$/, "")
      ?? (auth.isLocalMode && socket.status === "connected" ? "This Mac" : null),
  );
  const model = $derived(
    models.options.find((m) => m.value === (picked.model ?? models.defaultModel?.value)) ?? null,
  );
  const settings = $derived(
    normalizeSettings({ ...threads.getSettings(null), model: model?.value ?? "", ...picked }, model),
  );
  const repo = $derived(
    project ? agentName({ cwd: worktrees.repoRoot ?? project }) : null,
  );

  $effect(() => {
    // Lists can change while disconnected, so refetch on every (re)connect.
    if (socket.status === "connected") {
      threads.fetch();
      models.fetch();
      threads.fetchCollaborationPresets();
    }
  });

  async function chooseRepo(path: string) {
    project = path;
    repoPickerOpen = false;
    worktrees.select(path);
    if (!worktrees.repoRoot) await worktrees.inspect(path);
  }

  async function startTask(text: string) {
    error = null;
    try {
      const collaborationMode = settings.model
        ? threads.resolveCollaborationMode(settings.mode, settings.model, settings.reasoningEffort)
        : undefined;
      const threadId = await threads.start(project, {
        collaborationMode,
        serviceTier: settings.serviceTier,
        personality: settings.personality,
        sandbox: settings.sandbox,
      });
      messages.startTurn(threadId, text, turnParams(threadId, text, settings, collaborationMode));
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't start the task.";
    }
  }
</script>

<svelte:head>
  <title>Zane</title>
</svelte:head>

<div class="home">
  <header>
    <span class="wordmark">zane</span>
    <a class="round" href="/settings" aria-label="Settings">
      <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="17" x2="20" y2="17" /><circle cx="9" cy="7" r="2.2" /><circle cx="15" cy="17" r="2.2" /></svg>
    </a>
  </header>

  {#if socket.status === "error" || socket.status === "disconnected"}
    <p class="error" role="alert">
      {socket.error ?? "Not connected."}
      <button type="button" onclick={() => connectionManager.requestConnect()}>Reconnect</button>
    </p>
  {/if}
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}

  <MacCard
    name={macName}
    running={sections.running.length}
    levels={heatLevels(account.usage?.dailyUsageBuckets ?? [], WEEKS)}
    weeks={WEEKS}
    weeklyPercent={weeklyLimit(account.rateLimits)}
  />

  {#if sections.waiting.length}
    <section class="section">
      <h2 class="waiting"><span class="dot"></span>Waiting on you</h2>
      {#each sections.waiting as { thread, request } (thread.id)}
        <AgentRow href="/thread/{thread.id}" agent={agentName(thread)} waiting>
          {#if request?.approval?.command}
            Wants to run <code>{request.approval.command}</code>
          {:else}
            {requestSummary(request)}
          {/if}
          {#snippet trailing()}
            <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 6 15 12 9 18" /></svg>
          {/snippet}
        </AgentRow>
      {/each}
    </section>
  {/if}

  <section class="section">
    {#if sections.running.length}
      <h2>Running</h2>
      {#each sections.running as thread (thread.id)}
        <AgentRow href="/thread/{thread.id}" agent={agentName(thread)}>
          {taskTitle(thread)}
          {#snippet trailing()}<ShimmerDot />{/snippet}
        </AgentRow>
      {/each}
    {/if}

    <button class="done" type="button" aria-expanded={showDone} onclick={() => (showDone = !showDone)}>
      <span>Done today</span>
      <span class="count">{sections.doneToday.length} {sections.doneToday.length === 1 ? "task" : "tasks"}</span>
    </button>
    {#if showDone}
      {#each sections.doneToday as thread (thread.id)}
        <AgentRow href="/thread/{thread.id}" agent={agentName(thread)}>{taskTitle(thread)}</AgentRow>
      {/each}
    {/if}
  </section>

  <div class="composer">
    <Composer
      label="Start a task"
      placeholder="Start a task…"
      ready={!!project && socket.status === "connected"}
      onSend={startTask}
      onOptions={() => (optionsOpen = true)}
    >
      {#snippet chip()}
        <button class="chip" type="button" onclick={() => (repoPickerOpen = true)}>{repo ?? "Pick repo"}</button>
      {/snippet}
    </Composer>
  </div>
</div>

<ComposerOptions
  open={optionsOpen}
  {settings}
  models={models.options}
  onChange={(update) => (picked = { ...picked, ...update })}
  onClose={() => (optionsOpen = false)}
/>

<WorktreeModal
  open={repoPickerOpen}
  {project}
  on:close={() => (repoPickerOpen = false)}
  on:confirm={(e) => chooseRepo(e.detail.project)}
/>

<style>
  .home {
    max-width: var(--app-max-width);
    min-height: 100%;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 22px;
    padding: 20px var(--space-md) var(--space-md);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--space-xs);
  }

  .wordmark {
    color: var(--green);
    font-family: var(--font-mono);
    font-size: var(--text-xl);
    font-weight: 500;
  }

  .round {
    width: var(--touch);
    height: var(--touch);
    display: grid;
    place-items: center;
    border-radius: var(--radius-full);
    background: var(--surface);
    color: var(--text);
  }

  svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .error {
    margin: 0;
    padding: var(--space-sm) var(--space-md);
    border-radius: var(--radius-lg);
    background: var(--red-surface);
    color: var(--red);
    font-size: var(--text-md);
  }

  .error button {
    margin-left: var(--space-sm);
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-xs);
  }

  h2 {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    margin: 0;
    padding: 0 var(--space-xs) var(--space-xs);
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 500;
  }

  h2.waiting {
    color: var(--amber);
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-full);
    background: var(--amber);
  }

  code {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }

  .chevron {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    stroke: var(--amber-text);
    stroke-width: 2;
  }

  .done {
    display: flex;
    justify-content: space-between;
    margin-top: var(--space-xs);
    padding: 12px;
    border: 0;
    border-top: 1px solid var(--line);
    background: transparent;
    color: var(--muted);
    font-size: var(--text-md);
    cursor: pointer;
  }

  .count {
    color: var(--text);
  }

  .composer {
    position: sticky;
    bottom: var(--space-md);
    margin-top: auto;
  }

  .chip {
    height: 36px;
    align-self: center;
    max-width: 40%;
    overflow: hidden;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--surface-2);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    white-space: nowrap;
    text-overflow: ellipsis;
    cursor: pointer;
  }
</style>
