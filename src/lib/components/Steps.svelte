<script lang="ts">
  import type { Step } from "../labels";

  interface Props {
    steps: Step[];
  }

  const { steps }: Props = $props();
  const marks = { done: "✓", failed: "×", running: "•", waiting: "•" } as const;
</script>

<ol class="steps">
  {#each steps as step (step.id)}
    <li>
      <details>
        <summary>
          <span class={["mark", step.state]}>{marks[step.state]}</span>
          <span class="title">{step.title}</span>
          {#if step.added}<span class="added">+{step.added}</span>{/if}
          {#if step.removed}<span class="removed">−{step.removed}</span>{/if}
        </summary>
        <pre>{step.detail}{step.body.trim() ? `\n\n${step.body.trim()}` : ""}</pre>
      </details>
    </li>
  {/each}
</ol>

<style>
  .steps {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0 0 0 12px;
    border-left: 1px solid var(--line);
    list-style: none;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-code);
    line-height: 18px;
  }

  summary {
    display: flex;
    gap: 6px;
    list-style: none;
    cursor: pointer;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  .title {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .mark.done,
  .added {
    color: var(--green);
  }

  .mark.failed,
  .removed {
    color: var(--red);
  }

  .mark.waiting {
    color: var(--amber);
  }

  .mark.running {
    color: var(--green);
    animation: pulse 1.6s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }

  pre {
    max-height: 16rem;
    margin: 6px 0 4px;
    overflow: auto;
    padding: var(--space-sm) 10px;
    border-radius: var(--radius-sm);
    background: var(--surface);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
