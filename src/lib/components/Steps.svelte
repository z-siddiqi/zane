<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";

  import type { Step, StepIcon } from "../labels";

  interface Props {
    steps: Step[];
  }

  const { steps }: Props = $props();
  const open = new SvelteSet<string>();

  const ICONS: Record<StepIcon, string> = {
    look: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
    edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
    run: "M4 17l6-6-6-6M12 19h8",
    tool: "M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5",
    hook: "M12 3v10a4 4 0 0 1-8 0M12 3h4M12 7h3",
    wait: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
    agent: "M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  };
</script>

<ol class="steps">
  {#each steps as step (step.id)}
    <li>
      <button
        type="button"
        aria-expanded={open.has(step.id)}
        onclick={() => (open.has(step.id) ? open.delete(step.id) : open.add(step.id))}
      >
        <svg class={step.state} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[step.icon]} /></svg>
        <span class="text">
          <span class="title">{step.title}{step.rest ? "." : ""}</span>
          {step.rest}
          {#if step.added}<span class="added">+{step.added}</span>{/if}
          {#if step.removed}<span class="removed">−{step.removed}</span>{/if}
        </span>
      </button>
      {#if step.output}
        <pre class={["output", step.state]}>{step.output}</pre>
      {/if}
      {#if open.has(step.id) && step.detail}
        <pre>{step.detail}</pre>
      {/if}
    </li>
  {/each}
</ol>

<style>
  .steps {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  button {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    min-height: var(--touch);
    padding: 6px 0;
    border: 0;
    background: none;
    color: var(--muted);
    font-size: var(--text-md);
    line-height: 21px;
    text-align: left;
    cursor: pointer;
  }

  svg {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    margin-top: 2px;
    fill: none;
    stroke: var(--faint);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  svg.running {
    stroke: var(--green);
    animation: pulse 1.6s ease-in-out infinite;
  }

  svg.failed {
    stroke: var(--red);
  }

  svg.waiting {
    stroke: var(--amber);
  }

  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    svg.running {
      animation: none;
    }
  }

  .text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .title {
    color: var(--text);
  }

  .added,
  .removed {
    font-family: var(--font-mono);
    font-size: var(--text-code);
  }

  .added {
    color: var(--green);
  }

  .removed {
    color: var(--red);
  }

  pre {
    max-height: 16rem;
    margin: 0 0 6px 28px;
    overflow: auto;
    padding: var(--space-sm) 10px;
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-code);
    line-height: 18px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .output.failed {
    background: var(--red-surface);
    color: var(--text);
  }
</style>
