<script lang="ts">
  import { account } from "../lib/account.svelte";
  import { anchors } from "../lib/anchors.svelte";
  import { auth } from "../lib/auth.svelte";
  import { config } from "../lib/config.svelte";
  import { agentLines, heatLevels, inScope, taskOwner, taskTitle, weeklyLimit, type Target } from "../lib/home";
  import { projects } from "../lib/projects.svelte";
  import { socket } from "../lib/socket.svelte";
  import { tasks } from "../lib/tasks.svelte";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import FolderIcon from "../lib/components/FolderIcon.svelte";
  import AgentStrip from "../lib/components/AgentStrip.svelte";
  import NewTaskComposer from "../lib/components/NewTaskComposer.svelte";
  import MacCard from "../lib/components/MacCard.svelte";
  import NewAgentSheet from "../lib/components/NewAgentSheet.svelte";
  import ScopeSheet from "../lib/components/ScopeSheet.svelte";
  import TargetSheet from "../lib/components/TargetSheet.svelte";
  import SwipeRow from "../lib/components/SwipeRow.svelte";
  import TaskRow from "../lib/components/TaskRow.svelte";

  const WEEKS = 26;

  let picked = $state<Target | null>(null);
  let targetsOpen = $state(false);
  let newAgentOpen = $state(false);
  let scopeOpen = $state(false);

  const scope = $derived(projects.scope);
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

  function pick(next: Target) {
    picked = next;
    targetsOpen = false;
    document.getElementById("composer-input")?.focus();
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
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
      {#if waitingElsewhere}<span class="elsewhere" role="img" aria-label="Something elsewhere is waiting on you"></span>{/if}
    </button>
    <a class="round" href="/settings" aria-label="Settings">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="17" x2="20" y2="17" /><circle cx="9" cy="7" r="2.2" /><circle cx="15" cy="17" r="2.2" /></svg>
    </a>
  </header>

  {#if socket.status === "error" || socket.status === "disconnected"}
    <p class="alert" role="alert">
      {socket.error ?? "Not connected."}
      <button type="button" onclick={() => socket.connect(config.url)}>Reconnect</button>
    </p>
  {/if}

  {#if !projects.loaded || (projects.list.length && scope !== "other")}
    <AgentStrip {agents} loading={!projects.loaded} onNew={() => (newAgentOpen = true)} />
  {/if}

  <MacCard
    name={macName}
    levels={heatLevels(account.dailyUsage, WEEKS)}
    weeks={WEEKS}
    weeklyPercent={weeklyLimit(account.limits?.rateLimits ?? null)}
    loading={!tasks.loaded}
  />

  <section class="tasks" aria-label="Tasks" aria-busy={!tasks.loaded}>
    {#each shown as task (task.id)}
      <SwipeRow label={taskTitle(task)} onDelete={() => (tasks.confirming = task)}>
        <TaskRow {task} owner={taskOwner(task, projects.list)} showProject={scope === "all"} />
      </SwipeRow>
    {:else}
      {#if tasks.loaded}
        <p class="empty">No tasks yet.</p>
      {:else}
        {#each [0, 1, 2, 3] as i (i)}
          <span class="placeholder" aria-hidden="true">
            <span class="skeleton tile"></span>
            <span class="lines"><span class="skeleton title"></span><span class="skeleton place"></span></span>
          </span>
        {/each}
      {/if}
    {/each}
  </section>

  <NewTaskComposer
    cwd={target?.path}
    placeholder={target?.agent ? `Ask ${target.name}…` : target ? `Start a task in ${target.name}…` : "Start a task…"}
  >
    {#snippet chip()}
      <button class="to" type="button" onclick={() => (targetsOpen = true)}>
        <span class="prefix">To</span>
        {#if target?.agent}
          <AgentGlyph name={target.name} size={22} ground="bg" />
        {:else if target}
          <FolderIcon size={26} />
        {/if}
        <span class="name truncate">
          {target ? [target.name, target.agent && target.project?.name].filter(Boolean).join(" · ") : "Pick an agent or folder"}
        </span>
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
      </button>
    {/snippet}
  </NewTaskComposer>
</div>

<ScopeSheet
  open={scopeOpen}
  {scope}
  onClose={() => (scopeOpen = false)}
  onPick={(next) => {
    projects.scope = next;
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
    font-size: 1.5rem;
    font-weight: 600;
    letter-spacing: -0.01em;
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

  .alert button {
    margin-left: var(--space-sm);
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-weight: 600;
    text-decoration: underline;
  }

  .tasks {
    display: flex;
    flex-direction: column;
  }

  .placeholder {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px var(--space-xs);
  }

  .tile {
    width: 36px;
    height: 36px;
  }

  .lines {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .title {
    width: 180px;
    height: 12px;
  }

  .place {
    width: 90px;
    height: 10px;
  }

  .empty {
    margin: 0;
    padding: var(--space-sm) var(--space-xs);
    color: var(--muted);
    font-size: var(--text-md);
  }

  /* Full-width bar under the list, so it never covers the last rows. */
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
  }

  .to .prefix {
    color: var(--muted);
  }

  .to .name {
    font-weight: 500;
  }

  .to svg {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    stroke: var(--muted);
    stroke-width: 2.2;
  }
</style>
