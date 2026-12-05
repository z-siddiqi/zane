<script lang="ts">
  import type { ApprovalRequest } from "../types";

  interface Props {
    approval: ApprovalRequest;
    onAllow: (always: boolean) => void;
    onDeny: () => void;
    onStop: () => void;
  }

  const { approval, onAllow, onDeny, onStop }: Props = $props();

  const outcome: Record<ApprovalRequest["status"], string> = {
    pending: "",
    approved: "Allowed",
    declined: "Denied · the agent will carry on without it",
    cancelled: "Stopped",
  };
  const pending = $derived(approval.status === "pending");

  function handleKeydown(e: KeyboardEvent) {
    if (!pending || e.metaKey || e.ctrlKey || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const action = { y: () => onAllow(false), a: () => onAllow(true), n: onDeny, Escape: onStop }[e.key];
    if (action) {
      e.preventDefault();
      action();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<section class="card" aria-label="Waiting on you">
  <span class="label"><span class="dot"></span>Waiting on you</span>
  {#if approval.command}
    <code>$ {approval.command}</code>
  {/if}
  {#each [approval.filePath, approval.grantRoot].filter(Boolean) as path (path)}
    <code>{path}</code>
  {/each}
  {#if approval.description && approval.description !== approval.command}
    <p>{approval.description}</p>
  {/if}
  {#if pending}
    <div class="actions">
      <button class="allow" type="button" onclick={() => onAllow(false)}>Allow</button>
      <button class="always" type="button" onclick={() => onAllow(true)}>Always</button>
      <button class="deny" type="button" onclick={onDeny}>Deny</button>
    </div>
    <button class="stop" type="button" onclick={onStop}>Stop the task instead</button>
  {:else}
    <p class={["outcome", approval.status]}>{outcome[approval.status]}</p>
  {/if}
</section>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: var(--radius-xl);
    background: var(--amber-surface);
  }

  .label {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    color: var(--amber);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-full);
    background: var(--amber);
  }

  code {
    font-family: var(--font-mono);
    font-size: var(--text-md);
    overflow-wrap: anywhere;
  }

  p {
    margin: 0;
    color: var(--amber-text);
    font-size: var(--text-md);
  }

  .actions {
    display: flex;
    gap: var(--space-sm);
  }

  .actions button {
    flex: 1;
    height: var(--touch);
    border: 0;
    border-radius: var(--radius-full);
    font-size: var(--text-base);
    font-weight: 500;
    cursor: pointer;
  }

  .allow {
    background: var(--green);
    color: var(--on-green);
    font-weight: 600;
  }

  .always {
    background: var(--amber-button);
    color: var(--text);
  }

  .deny {
    background: transparent;
    color: var(--amber-text);
  }

  .stop {
    align-self: center;
    padding: 0;
    border: 0;
    background: none;
    color: var(--amber-text);
    font-size: var(--text-sm);
    text-decoration: underline;
    cursor: pointer;
  }

  .outcome.approved {
    color: var(--green);
  }
</style>
