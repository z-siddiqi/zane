<script lang="ts">
  import type { Snippet } from "svelte";
  import AgentGlyph from "./AgentGlyph.svelte";

  interface Props {
    href: string;
    agent: string;
    waiting?: boolean;
    /** The line under the agent's name. */
    children: Snippet;
    trailing?: Snippet;
  }

  const { href, agent, waiting = false, children, trailing }: Props = $props();
</script>

<a class={["row", { waiting }]} {href}>
  <AgentGlyph name={agent} ground={waiting ? "bg" : "surface"} />
  <span class="text">
    <span class="agent">{agent}</span>
    <span class="detail">{@render children()}</span>
  </span>
  {@render trailing?.()}
</a>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 12px;
    border-radius: var(--radius-lg);
    color: var(--text);
    text-decoration: none;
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

  .detail {
    overflow: hidden;
    color: var(--muted);
    font-size: var(--text-md);
    line-height: 20px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .waiting .detail {
    color: var(--amber-text);
  }
</style>
