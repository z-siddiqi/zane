<script lang="ts">
  import { account } from "../lib/account.svelte";
  import { anchors } from "../lib/anchors.svelte";
  import { auth } from "../lib/auth.svelte";
  import { connectionManager } from "../lib/connection-manager.svelte";
  import {
    agentConfig,
    heatLevels,
    homeSections,
    projectInstructions,
    projectSections,
    requestSummary,
    taskDate,
    taskTitle,
    threadOwner,
    weeklyLimit,
    type Line,
    type ProjectSection as Section,
    type Target,
  } from "../lib/home";
  import { messages } from "../lib/messages.svelte";
  import { models } from "../lib/models.svelte";
  import { projects } from "../lib/projects.svelte";
  import { normalizeSettings, turnParams } from "../lib/runtime-controls";
  import { socket } from "../lib/socket.svelte";
  import { threads } from "../lib/threads.svelte";
  import { tools } from "../lib/tools.svelte";
  import { worktrees } from "../lib/worktrees.svelte";
  import type { ThreadSettings } from "../lib/types";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import AgentRow from "../lib/components/AgentRow.svelte";
  import Composer from "../lib/components/Composer.svelte";
  import ComposerOptions from "../lib/components/ComposerOptions.svelte";
  import MacCard from "../lib/components/MacCard.svelte";
  import NewAgentSheet from "../lib/components/NewAgentSheet.svelte";
  import ProjectSection from "../lib/components/ProjectSection.svelte";
  import ShimmerDot from "../lib/components/ShimmerDot.svelte";
  import TargetSheet from "../lib/components/TargetSheet.svelte";
  import WorktreeModal from "../lib/components/WorktreeModal.svelte";

  const WEEKS = 26;

  let picked = $state<Target | null>(null);
  let pickedSettings = $state<Partial<ThreadSettings>>({});
  let optionsOpen = $state(false);
  let targetsOpen = $state(false);
  let folderPickerOpen = $state(false);
  let newAgentOpen = $state(false);
  let error = $state<string | null>(null);

  const sections = $derived(homeSections(threads.list, messages.pendingRequests));
  const grouped = $derived(projectSections(projects.list, threads.list, sections));
  /** Where a task goes unless picked: the agent you used last, else the first agent. */
  const target = $derived.by((): Target | null => {
    if (picked) return picked;
    for (const thread of [...threads.list].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))) {
      const owner = threadOwner(thread, projects.list);
      if (owner.agent) return { ...owner, path: owner.agent.path };
    }
    const project = projects.list.find((p) => p.agents.length);
    return project ? { name: project.agents[0].name, path: project.agents[0].path, project, agent: project.agents[0] } : null;
  });
  const macName = $derived(
    anchors.list[0]?.hostname.replace(/\.local$/, "")
      ?? (auth.isLocalMode && socket.status === "connected" ? "This Mac" : null),
  );
  const model = $derived(
    models.options.find((m) => m.value === (pickedSettings.model ?? models.defaultModel?.value)) ?? null,
  );
  const settings = $derived(
    normalizeSettings({ ...threads.getSettings(null), model: model?.value ?? "", ...pickedSettings }, model),
  );

  $effect(() => {
    // Lists can change while disconnected, so refetch on every (re)connect.
    if (socket.status === "connected") {
      threads.fetch();
      models.fetch();
      threads.fetchCollaborationPresets();
    }
  });

  function pick(next: Target) {
    picked = next;
    targetsOpen = false;
    document.getElementById("composer-input")?.focus();
  }

  function pickLine(section: Section, line: Line) {
    pick({ name: line.name, path: line.path, project: section.project, agent: line.agent });
  }

  async function chooseFolder(path: string) {
    folderPickerOpen = false;
    pick({ ...threadOwner({ id: "", cwd: path }, projects.list), path });
    worktrees.select(path);
    if (!worktrees.repoRoot) await worktrees.inspect(path);
  }

  async function startTask(text: string) {
    if (!target) return;
    error = null;
    try {
      const collaborationMode = settings.model
        ? threads.resolveCollaborationMode(settings.mode, settings.model, settings.reasoningEffort)
        : undefined;
      if (target.agent) {
        // Without the tool list an agent would get every tool, so don't start.
        await tools.ready();
        if (tools.error) throw new Error(`Couldn't load tools: ${tools.error}`);
      }
      const threadId = await threads.start(target.path, {
        collaborationMode,
        serviceTier: settings.serviceTier,
        personality: settings.personality,
        sandbox: settings.sandbox,
        developerInstructions: target.project ? projectInstructions(target.project) : undefined,
        config: target.agent ? agentConfig(target.agent, tools.list, tools.appIds) : undefined,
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
        {@const owner = threadOwner(thread, projects.list)}
        <AgentRow href="/thread/{thread.id}" agent={owner.name} project={owner.project?.name} waiting>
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

  <div class="projects">
    {#each grouped.projects as section (section.project.path)}
      <ProjectSection {section} onPick={(line) => pickLine(section, line)} />
    {/each}

    {#if grouped.other.length}
      <section class="other">
        <h2>{projects.list.length ? "Other" : "Recent work"}</h2>
        {#each grouped.other as thread (thread.id)}
          {@const owner = threadOwner(thread, projects.list)}
          <AgentRow href="/thread/{thread.id}" agent={owner.name} repo compact>
            {taskTitle(thread)}
            {#snippet trailing()}
              {#if sections.running.includes(thread)}<ShimmerDot />{:else}<span class="date">{taskDate(thread)}</span>{/if}
            {/snippet}
          </AgentRow>
        {/each}
      </section>
    {/if}

    {#if projects.list.length}
      <button class="new" type="button" onclick={() => (newAgentOpen = true)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>New agent
      </button>
    {/if}
  </div>

  <div class="composer">
    <Composer
      label="Start a task"
      placeholder={target?.agent ? `Ask ${target.name}…` : "Start a task…"}
      ready={!!target && socket.status === "connected"}
      onSend={startTask}
      onOptions={() => (optionsOpen = true)}
    >
      {#snippet chip()}
        <button class="to" type="button" onclick={() => (targetsOpen = true)}>
          <span class="muted">To</span>
          {#if target}<AgentGlyph name={target.name} size={22} ground="bg" />{/if}
          <span class={["name", { repo: target && !target.agent }]}>
            {target ? [target.name, target.agent && target.project?.name].filter(Boolean).join(" · ") : "Pick an agent or repo"}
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
  onChange={(update) => (pickedSettings = { ...pickedSettings, ...update })}
  onClose={() => (optionsOpen = false)}
/>

<TargetSheet
  open={targetsOpen}
  onClose={() => (targetsOpen = false)}
  onPick={pick}
  onOtherFolder={() => {
    targetsOpen = false;
    folderPickerOpen = true;
  }}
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

<WorktreeModal
  open={folderPickerOpen}
  project={target?.path ?? ""}
  on:close={() => (folderPickerOpen = false)}
  on:confirm={(e) => chooseFolder(e.detail.project)}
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

  .projects {
    display: flex;
    flex-direction: column;
  }

  .other {
    display: flex;
    flex-direction: column;
  }

  .other h2 {
    padding: 12px var(--space-xs) 6px;
    color: var(--text);
    font-size: var(--text-lg);
    font-weight: 600;
  }

  .new {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    min-height: var(--touch);
    padding: 0 var(--space-xs);
    border: 0;
    background: transparent;
    color: var(--muted);
    font-size: var(--text-md);
    cursor: pointer;
  }

  .new svg {
    width: 16px;
    height: 16px;
    stroke-width: 2.2;
  }

  .date {
    display: inline-block;
    flex-shrink: 0;
    color: var(--muted);
    font-size: var(--text-sm);
    white-space: nowrap;
  }

  .date::first-letter {
    text-transform: uppercase;
  }

  /* Full-width bar under the list, so it never covers the last rows. */
  .composer {
    position: sticky;
    bottom: 0;
    margin: auto calc(-1 * var(--space-md)) calc(-1 * var(--space-md));
    padding: var(--space-sm) 12px calc(var(--space-sm) + env(safe-area-inset-bottom));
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

  .to .repo {
    font-family: var(--font-mono);
    font-weight: 400;
  }

  .to svg {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    stroke: var(--muted);
    stroke-width: 2.2;
  }
</style>
