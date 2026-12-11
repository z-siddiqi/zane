<script lang="ts">
  import { renderMarkdown } from "../markdown";
  import type { Message } from "../types";

  interface Props {
    message: Message;
    disabled?: boolean;
    /** Only the newest plan can be approved; older ones are history. */
    latest?: boolean;
    /** Whether it's been approved or answered since. */
    answered?: boolean;
    onApprove: () => void;
  }

  const { message, disabled = false, latest = false, answered = false, onApprove }: Props = $props();

  const pending = $derived(latest && !answered);

  function handleKeydown(e: KeyboardEvent) {
    if (pending && !disabled && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onApprove();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<section class={["card", { history: !latest }]} aria-label="Plan">
  <details open={latest}>
    <summary>
      <span>Made a plan</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </summary>
    <svelte:boundary>
      <div class="plan">{@html renderMarkdown(message.text)}</div>
      {#snippet failed()}<p class="plan">{message.text}</p>{/snippet}
    </svelte:boundary>
  </details>
  {#if pending}
    <div class="actions">
      <button type="button" {disabled} onclick={onApprove}>Approve</button>
      <span>or reply with changes</span>
    </div>
  {:else if latest}
    <span class="approved">Approved</span>
  {/if}
</section>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: var(--radius-xl);
    background: var(--surface);
  }

  .history {
    opacity: 0.6;
  }

  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    list-style: none;
    font-size: var(--text-base);
    font-weight: 500;
    cursor: pointer;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: var(--muted);
    stroke-width: 2;
    transition: transform var(--transition-fast);
  }

  details[open] svg {
    transform: rotate(180deg);
  }

  .plan {
    max-height: 24rem;
    margin: 12px 0 0;
    overflow-y: auto;
    color: var(--text);
    font-size: var(--text-md);
    line-height: 20px;
    overflow-wrap: anywhere;
  }

  .plan :global(:is(p, ul, ol, pre)) {
    margin: 0 0 var(--space-sm);
  }

  .plan :global(:is(h1, h2, h3, h4)) {
    margin: var(--space-sm) 0 var(--space-xs);
    font-size: var(--text-base);
  }

  .plan :global(:is(ul, ol)) {
    padding-left: 1.25rem;
  }

  .plan :global(code) {
    font-family: var(--font-mono);
    font-size: 0.9em;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--muted);
    font-size: var(--text-sm);
  }

  button {
    height: var(--touch);
    padding: 0 20px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--green);
    color: var(--on-green);
    font-size: var(--text-base);
    font-weight: 600;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .approved {
    color: var(--green);
    font-size: var(--text-sm);
    font-weight: 500;
  }
</style>
