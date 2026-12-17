<script lang="ts">
  import type { ChatAgent } from "../labels";
  import AgentGlyph from "./AgentGlyph.svelte";

  interface Props {
    agent: ChatAgent;
    onOpen: (taskId: string) => void;
  }

  const { agent, onOpen }: Props = $props();
  const status = $derived({ running: "subagent", done: "subagent · done", failed: "subagent · stopped" }[agent.state]);
</script>

<div class="subagent">
  <AgentGlyph name={agent.name} size={32} />
  <div class="column">
    <span class="who">{agent.name} · {status}</span>
    <button class="bubble" type="button" onclick={() => onOpen(agent.id)}>
      {#if agent.state === "running"}
        <span class="dots" role="img" aria-label="Working"><span></span><span></span><span></span></span>
      {:else}
        <span class="answer">{agent.answer || (agent.state === "done" ? "Finished" : "Stopped")}</span>
        <span class="open">Open its task</span>
      {/if}
    </button>
  </div>
</div>

<style>
  .subagent {
    display: flex;
    align-items: flex-end;
    gap: 10px;
  }

  .column {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
  }

  .who {
    color: var(--faint);
    font-size: var(--text-sm);
  }

  .bubble {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-sm);
    padding: 10px 14px;
    border: 0;
    border-radius: 18px 18px 18px 6px;
    background: var(--surface);
    color: var(--text);
    font-size: var(--text-md);
    line-height: 20px;
    text-align: left;
    cursor: pointer;
  }

  .answer {
    display: -webkit-box;
    -webkit-line-clamp: 6;
    line-clamp: 6;
    -webkit-box-orient: vertical;
    overflow: hidden;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .open {
    color: var(--muted);
    font-size: var(--text-sm);
    text-decoration: underline;
  }

  .dots {
    display: flex;
    gap: 4px;
    padding: 7px 0;
  }

  .dots span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--green);
    animation: pulse 1.6s ease-in-out infinite;
  }

  .dots span:nth-child(2) {
    animation-delay: 0.2s;
  }

  .dots span:nth-child(3) {
    animation-delay: 0.4s;
  }

  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .dots span {
      animation: none;
    }
  }
</style>
