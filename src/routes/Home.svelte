<script module lang="ts">
  import type { Scope } from "../lib/home";

  /** Lasts while the app is open, so a picked project survives opening a task; a fresh load shows everything. */
  let scope = $state<Scope>("all");
</script>

<script lang="ts">
  import { account } from "../lib/account.svelte";
  import { anchors } from "../lib/anchors.svelte";
  import { auth } from "../lib/auth.svelte";
  import { connectionManager } from "../lib/connection-manager.svelte";
  import { agentLines, heatLevels, inScope, taskOwner, taskTitle, weeklyLimit, type Target } from "../lib/home";
  import { models } from "../lib/models.svelte";
  import { projects } from "../lib/projects.svelte";
  import { newTaskOptions } from "../lib/runtime-controls";
  import { socket } from "../lib/socket.svelte";
  import { tasks } from "../lib/tasks.svelte";
  import type { TaskOptions } from "../lib/types";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import FolderIcon from "../lib/components/FolderIcon.svelte";
  import AgentStrip from "../lib/components/AgentStrip.svelte";
  import Composer from "../lib/components/Composer.svelte";
  import ComposerOptions from "../lib/components/ComposerOptions.svelte";
  import MacCard from "../lib/components/MacCard.svelte";
  import NewAgentSheet from "../lib/components/NewAgentSheet.svelte";
  import ScopeSheet from "../lib/components/ScopeSheet.svelte";
  import TargetSheet from "../lib/components/TargetSheet.svelte";
  import SwipeRow from "../lib/components/SwipeRow.svelte";
  import TaskRow from "../lib/components/TaskRow.svelte";

  const WEEKS = 26;

  let picked = $state<Target | null>(null);
  let picks = $state<Partial<TaskOptions>>({});
  let optionsOpen = $state(false);
  let targetsOpen = $state(false);
  let newAgentOpen = $state(false);
  let scopeOpen = $state(false);
  let error = $state<string | null>(null);

  const shown = $derived(tasks.list.filter((t) => inScope(t, scope, projects.list)).sort((a, b) => b.updatedAt - a.updatedAt));
  const agents = $derived(agentLines(projects.list, tasks.list).filter((l) => inScope({ cwd: l.agent.path }, scope, projects.list)));
  /** While one project shows, whether something outside it is waiting on you. */
  const waitingElsewhere = $derived(scope !== "all" && tasks.list.some((t) => t.state === "waiting" && !inScope(t, scope, projects.list)));
  const scopeName = $derived(scope === "all" ? "Everything" : scope === "other" ? "Other folders" : scope.name);
  /** Where a task goes unless picked: the agent you used last, else the first agent. */
  const target = $derived.by((): Target | null => {
    if (picked) return picked;
    for (const task of tasks.list) {
      const owner = taskOwner(task, projects.list);
      if (owner.agent) return { ...owner, path: owner.agent.path };
    }
    const project = projects.list.find((p) => p.agents.length);
    return project ? { name: project.agents[0].name, path: project.agents[0].path, project, agent: project.agents[0] } : null;
  });
  const macName = $derived(
    anchors.list[0]?.hostname.replace(/\.local$/, "")
      ?? (auth.isLocalMode && socket.status === "connected" ? "This Mac" : null),
  );
  const settings = $derived(newTaskOptions(picks, models.options, models.defaultModel));

  $effect(() => {
    // Lists can change while disconnected, so refetch on every (re)connect.
    if (socket.status === "connected") models.fetch();
  });

  function pick(next: Target) {
    picked = next;
    targetsOpen = false;
    document.getElementById("composer-input")?.focus();
  }

  async function startTask(text: string, images: string[]) {
    if (!target) return;
    error = null;
    try {
      await tasks.start({ cwd: target.path, text, images, options: settings });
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
    <!-- The title is the switcher: Everything, or one project. -->
    <button class="scope" type="button" aria-label="Showing {scopeName}. Change" onclick={() => (scopeOpen = true)}>
      {scopeName}
      <svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
      {#if waitingElsewhere}<span class="elsewhere" role="img" aria-label="Something elsewhere is waiting on you"></span>{/if}
    </button>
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

  {#if projects.list.length && scope !== "other"}
    <AgentStrip {agents} onNew={() => (newAgentOpen = true)} />
  {/if}

  <MacCard
    name={macName}
    levels={heatLevels(account.usage?.dailyUsageBuckets ?? [], WEEKS)}
    weeks={WEEKS}
    weeklyPercent={weeklyLimit(account.rateLimits)}
  />

  <section class="tasks" aria-label="Tasks">
    {#each shown as task (task.id)}
      <SwipeRow label={taskTitle(task)} onDelete={() => (tasks.confirming = task)}>
        <TaskRow {task} owner={taskOwner(task, projects.list)} showProject={scope === "all"} />
      </SwipeRow>
    {:else}
      <p class="empty">No tasks yet.</p>
    {/each}
  </section>

  <div class="composer">
    <Composer
      label="Start a task"
      placeholder={target?.agent ? `Ask ${target.name}…` : target ? `Start a task in ${target.name}…` : "Start a task…"}
      ready={!!target && socket.status === "connected"}
      onSend={startTask}
      onOptions={() => (optionsOpen = true)}
    >
      {#snippet chip()}
        <button class="to" type="button" onclick={() => (targetsOpen = true)}>
          <span class="muted">To</span>
          {#if target?.agent}
            <AgentGlyph name={target.name} size={22} ground="bg" />
          {:else if target}
            <FolderIcon size={26} />
          {/if}
          <span class="name">
            {target ? [target.name, target.agent && target.project?.name].filter(Boolean).join(" · ") : "Pick an agent or folder"}
          </span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
        </button>
      {/snippet}
    </Composer>
  </div>
</div>

<ComposerOptions
  open={optionsOpen}
  {settings}
  models={models.options}
  onChange={(update) => (picks = { ...picks, ...update })}
  onClose={() => (optionsOpen = false)}
/>

<ScopeSheet
  open={scopeOpen}
  {scope}
  onClose={() => (scopeOpen = false)}
  onPick={(next) => {
    scope = next;
    scopeOpen = false;
  }}
/>

<TargetSheet
  open={targetsOpen}
  onClose={() => (targetsOpen = false)}
  onPick={pick}
/>

<NewAgentSheet
  open={newAgentOpen}
  project={target?.project}
  onClose={() => (newAgentOpen = false)}
  onCreated={(agent, project) => {
    newAgentOpen = false;
    pick({ name: agent.name, path: agent.path, project, agent });
  }}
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

  .scope {
    position: relative;
    min-width: 0;
    min-height: var(--touch);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 1.5rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    cursor: pointer;
  }

  .scope svg {
    width: 18px;
    height: 18px;
    margin-top: 3px;
    flex-shrink: 0;
    stroke: var(--muted);
    stroke-width: 2.4;
  }

  .elsewhere {
    width: 8px;
    height: 8px;
    flex-shrink: 0;
    border-radius: var(--radius-full);
    background: var(--amber);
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

  .tasks {
    display: flex;
    flex-direction: column;
  }

  .empty {
    margin: 0;
    padding: var(--space-sm) var(--space-xs);
    color: var(--muted);
    font-size: var(--text-md);
  }

  /* Full-width bar under the list, so it never covers the last rows. */
  .composer {
    position: sticky;
    bottom: 0;
    margin: auto calc(-1 * var(--space-md)) calc(-1 * var(--space-md));
    padding: var(--space-sm) 12px max(var(--space-sm), env(safe-area-inset-bottom));
    background: var(--bg);
  }

  .to {
    flex: 1;
    min-width: 0;
    height: 40px;
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    padding: 0 var(--space-sm);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text);
    font-size: var(--text-md);
    text-align: left;
    cursor: pointer;
  }

  .to .muted {
    color: var(--muted);
  }

  .to .name {
    overflow: hidden;
    font-weight: 500;
    white-space: nowrap;
    text-overflow: ellipsis;
  }


  .to svg {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    stroke: var(--muted);
    stroke-width: 2.2;
  }
</style>
