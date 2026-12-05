<script lang="ts">
  import type { Step } from "../labels";

  interface Props {
    steps: Step[];
  }

  const { steps }: Props = $props();
</script>

<ol class="timeline">
  {#each steps as step (step.id)}
    <li class={step.state}>
      <span class="rail" aria-hidden="true"><span class="node"></span></span>
      <details>
        <summary>{step.title}</summary>
        <span class="detail">
          {step.detail}
          {#if step.added}<span class="added">+{step.added}</span>{/if}
          {#if step.removed}<span class="removed">−{step.removed}</span>{/if}
        </span>
        {#if step.body.trim()}<pre>{step.body.trim()}</pre>{/if}
      </details>
    </li>
  {/each}
</ol>

<style>
  .timeline {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    gap: 14px;
  }

  .rail {
    width: 20px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  /* The rail runs between nodes, so it stops at the oldest step. */
  li:not(:last-child) .rail::after {
    content: "";
    flex: 1;
    width: 1px;
    background: var(--line);
  }

  .node {
    width: 10px;
    height: 10px;
    margin-top: 6px;
    border: 2px solid var(--green);
    border-radius: var(--radius-full);
  }

  .failed .node {
    border-color: var(--red);
  }

  details {
    flex: 1;
    min-width: 0;
    padding-bottom: var(--space-md);
  }

  summary {
    list-style: none;
    font-size: var(--text-base);
    font-weight: 500;
    line-height: 22px;
    cursor: pointer;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  .detail {
    display: block;
    overflow: hidden;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-code);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .added {
    color: var(--green);
  }

  .removed {
    color: var(--red);
  }

  pre {
    max-height: 16rem;
    margin: var(--space-sm) 0 0;
    overflow: auto;
    padding: var(--space-sm) 10px;
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
