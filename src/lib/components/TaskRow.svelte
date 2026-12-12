<script lang="ts">
  import { taskDate, taskTitle, type Owner } from "../home";
  import type { TaskSummary } from "../types";
  import AgentGlyph from "./AgentGlyph.svelte";
  import FolderIcon from "./FolderIcon.svelte";

  interface Props {
    task: TaskSummary;
    owner: Owner;
    /** Leave the project out when Home already shows only that project. */
    showProject: boolean;
  }

  const { task, owner, showProject }: Props = $props();
  const STATE_LABELS = { waiting: "waiting on you", working: "working", idle: "" } as const;
  const place = $derived(showProject && owner.project ? `${owner.project.name} · ${owner.name}` : owner.name);
</script>

<!-- State shows as shape, as in the agent strip: a badge for waiting, a ring for working. -->
<a class="row" href="/thread/{task.id}">
  <span class={["icon", task.state]}>
    {#if owner.agent}<AgentGlyph name={owner.name} size={36} />{:else}<FolderIcon size={36} />{/if}
  </span>
  <span class="text">
    <span class="title">{taskTitle(task)}</span>
    <span class="place">{place}</span>
  </span>
  {#if task.state === "idle"}
    <span class="date">{taskDate(task)}</span>
  {:else}
    <span class="visually-hidden">{STATE_LABELS[task.state]}</span>
  {/if}
</a>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px var(--space-xs);
    box-sizing: border-box;
    color: var(--text);
    text-decoration: none;
  }

  .icon {
    position: relative;
    flex-shrink: 0;
    border-radius: 10px;
    background: var(--surface);
  }

  .working {
    box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--green);
  }

  .waiting::after {
    content: "";
    position: absolute;
    top: -3px;
    right: -3px;
    width: 10px;
    height: 10px;
    border: 2px solid var(--bg);
    border-radius: var(--radius-full);
    background: var(--amber);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .title,
  .place {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .title {
    font-size: var(--text-md);
    font-weight: 500;
    line-height: 20px;
  }

  .place,
  .date {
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
</style>
