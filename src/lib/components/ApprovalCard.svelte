<script lang="ts">
  import type { Request } from "../../../shared/api";

  interface Props {
    approval: NonNullable<Request["approval"]>;
    onAllow: (always: boolean) => void;
    onDeny: () => void;
    onStop: () => void;
  }

  const { approval, onAllow, onDeny, onStop }: Props = $props();

  function handleKeydown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const action = { y: () => onAllow(false), a: () => onAllow(true), n: onDeny, Escape: onStop }[e.key];
    if (action) {
      e.preventDefault();
      action();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<section class="ask" aria-label="Waiting on you">
  <span class="label"><span class="dot"></span>Waiting on you</span>
  {#if approval.command}
    <code>$ {approval.command}</code>
  {/if}
  {#each approval.access ?? [] as access}
    <code>{access}</code>
  {/each}
  {#if approval.description && approval.description !== approval.command}
    <p>{approval.description}</p>
  {/if}
  <div class="actions">
    <button class="button small green" type="button" onclick={() => onAllow(false)}>Allow</button>
    <button class="button small always" type="button" onclick={() => onAllow(true)}>Always</button>
    <button class="button small quiet" type="button" onclick={onDeny}>Deny</button>
  </div>
  <button class="stop" type="button" onclick={onStop}>Stop the task instead</button>
</section>

<style>
  .ask {
    gap: 12px;
  }

  .always {
    background: var(--amber-button);
    color: var(--text);
  }
</style>
