<script lang="ts">
  import { taskDate, taskTitle, type Line, type ProjectSection } from "../home";
  import AgentRow from "./AgentRow.svelte";
  import ShimmerDot from "./ShimmerDot.svelte";

  interface Props {
    section: ProjectSection;
    /** A row with no task yet: pick it in the composer instead. */
    onPick: (line: Line) => void;
  }

  const { section, onPick }: Props = $props();
</script>

<section aria-labelledby="project-{section.project.path}">
  <div class="head">
    <h2 id="project-{section.project.path}">{section.project.name}</h2>
    {#if section.status}<p>{section.status}</p>{/if}
  </div>
  {#if !section.agents.length && !section.repos.length}<p class="empty">No agents yet</p>{/if}

  {#each [...section.agents, ...section.repos] as line (line.path)}
    <AgentRow
      href={line.thread ? `/thread/${line.thread.id}` : undefined}
      onclick={() => onPick(line)}
      agent={line.name}
      repo={!line.agent}
      compact
    >
      {#if line.state === "waiting"}
        <span class="waiting">Waiting on you</span>
      {:else}
        {line.thread ? taskTitle(line.thread) : line.agent?.job || "No tasks yet"}
      {/if}
      {#snippet trailing()}
        {#if line.state === "running"}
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
    color: var(--amber);
  }
</style>
