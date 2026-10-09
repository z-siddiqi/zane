<script lang="ts" module>
  /** Element id the "N waiting" header chip focuses. */
  export const REQUEST_DOCK_ID = "request-dock";
</script>

<script lang="ts">
  import type { Message } from "../types";
  import ApprovalPrompt from "./ApprovalPrompt.svelte";
  import UserInputPrompt from "./UserInputPrompt.svelte";

  interface Props {
    requests: Message[];
    onApprove: (approvalId: string, forSession: boolean) => void;
    onDecline: (approvalId: string) => void;
    onCancel: (approvalId: string) => void;
    onAnswer: (messageId: string, answers: Record<string, string[]>) => void;
  }

  const { requests, onApprove, onDecline, onCancel, onAnswer }: Props = $props();

  // One at a time: the prompts own window-level shortcuts, so two on screen would both answer.
  const request = $derived(requests[0]);
</script>

{#if request}
  <section id={REQUEST_DOCK_ID} class="request-dock" aria-label="Waiting on you">
    {#if requests.length > 1}
      <div class="queue-count">1 of {requests.length} waiting</div>
    {/if}
    {#key request.id}
      {#if request.approval}
        {@const approval = request.approval}
        <ApprovalPrompt
          {approval}
          onApprove={(forSession) => onApprove(approval.id, forSession ?? false)}
          onDecline={() => onDecline(approval.id)}
          onCancel={() => onCancel(approval.id)}
        />
      {:else if request.userInputRequest}
        <UserInputPrompt
          request={request.userInputRequest}
          onSubmit={(answers) => onAnswer(request.id, answers)}
        />
      {/if}
    {/key}
  </section>
{/if}

<style>
  .request-dock {
    flex-shrink: 0;
    max-height: 45vh;
    overflow-y: auto;
    padding: var(--space-xs) 0;
    border-top: 1px solid var(--cli-border);
    background: var(--cli-bg);
  }

  .queue-count {
    padding: 0 var(--space-md);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--cli-text-muted);
  }
</style>
