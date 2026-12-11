<script lang="ts">
  import { taskDate, taskTitle, tasksHref, type ProjectSection } from "../home";
  import AgentRow from "./AgentRow.svelte";
  import ShimmerDot from "./ShimmerDot.svelte";

  const { section }: { section: ProjectSection } = $props();
</script>

<section aria-labelledby="project-{section.project.path}">
  <div class="head">
    <h2 id="project-{section.project.path}">{section.project.name}</h2>
    {#if section.status}<p>{section.status}</p>{/if}
  </div>
  {#if !section.agents.length && !section.repos.length}<p class="empty">No agents yet</p>{/if}

  {#each [...section.agents, ...section.repos] as line (line.path)}
    <AgentRow
      href={tasksHref(line.path)}
      title={line.agent || !line.thread ? line.name : taskTitle(line.thread)}
      folder={!line.agent}
      compact
    >
      {#if line.agent && line.state === "waiting"}
        <span class="waiting">Waiting on you</span>
      {:else if line.agent}
        {line.thread ? taskTitle(line.thread) : line.agent.job || "No tasks yet"}
      {:else}
        {line.name}
      {/if}
      {#snippet trailing()}
        {#if !line.agent && line.state === "waiting"}
          <span class="waiting">Waiting</span>
        {:else if line.state === "running"}
          <ShimmerDot />
        {:else if line.thread && !line.state}
          <span class="date">{taskDate(line.thread)}</span>
        {/if}
      {/snippet}
    </AgentRow>
  {/each}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    padding-bottom: 6px;
  }

  .head {
    padding: 12px var(--space-xs) 6px;
  }

  h2 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 600;
    line-height: 22px;
  }

  p,
  .date {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 18px;
  }

  .date {
    flex-shrink: 0;
    white-space: nowrap;
  }

  .date::first-letter {
    text-transform: uppercase;
  }

  .empty {
    padding: 0 var(--space-xs);
  }

  .waiting {
    flex-shrink: 0;
    color: var(--amber);
    font-size: var(--text-sm);
  }
</style>
