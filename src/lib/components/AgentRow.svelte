<script lang="ts">
  import type { Snippet } from "svelte";
  import AgentGlyph from "./AgentGlyph.svelte";

  interface Props {
    /** Opens a task; without it the row is a button. */
    href?: string;
    onclick?: () => void;
    agent: string;
    /** Shown after the name, as in "Writer · Augur". */
    project?: string;
    /** Repo names are set in mono, like paths. */
    repo?: boolean;
    waiting?: boolean;
    /** Smaller, flatter rows inside a project section. */
    compact?: boolean;
    /** The line under the agent's name. */
    children: Snippet;
    trailing?: Snippet;
  }

  const { href, onclick, agent, project, repo = false, waiting = false, compact = false, children, trailing }: Props = $props();
</script>

{#snippet body()}
  <AgentGlyph name={agent} size={compact ? 36 : 44} ground={waiting ? "bg" : "surface"} />
  <span class="text">
    <span class={["agent", { repo }]}>{agent}{#if project}<span class="project">{` · ${project}`}</span>{/if}</span>
    <span class="detail">{@render children()}</span>
  </span>
  {@render trailing?.()}
{/snippet}

{#if href}
  <a class={["row", { waiting, compact }]} {href}>{@render body()}</a>
{:else}
  <button type="button" class={["row", { waiting, compact }]} {onclick}>{@render body()}</button>
{/if}

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 12px;
    border: 0;
    border-radius: var(--radius-lg);
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }

  .compact {
    gap: 12px;
    padding: 8px var(--space-xs);
  }

  .waiting {
    padding: 12px;
    background: var(--amber-surface);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .agent {
    font-size: var(--text-lg);
    font-weight: 500;
    line-height: 22px;
  }

  .compact .agent {
    font-size: var(--text-md);
    line-height: 20px;
  }

  .repo {
    font-family: var(--font-mono);
    font-weight: 400;
  }

  .project {
    color: var(--muted);
    font-weight: 400;
  }

  .waiting .project {
    color: var(--amber-text);
  }

  .detail {
    overflow: hidden;
    color: var(--muted);
    font-size: var(--text-md);
    line-height: 20px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .compact .detail {
    font-size: var(--text-sm);
    line-height: 18px;
  }

  .waiting .detail {
    color: var(--amber-text);
  }
</style>
