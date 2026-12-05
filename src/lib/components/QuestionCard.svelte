<script lang="ts">
  import type { UserInputRequest } from "../types";

  interface Props {
    request: UserInputRequest;
    onAnswer: (answers: Record<string, string[]>) => void;
  }

  const { request, onAnswer }: Props = $props();

  // One answer per question: a chosen option's label, or typed text.
  const answers = $state<Record<string, string>>({});
  const pending = $derived(request.status === "pending");
  const complete = $derived(request.questions.every((q) => answers[q.id]?.trim()));

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!pending || !complete) return;
    onAnswer(Object.fromEntries(request.questions.map((q) => [q.id, [answers[q.id].trim()]])));
  }
</script>

<form class="card" aria-label="Question" onsubmit={submit}>
  <span class="label"><span class="dot"></span>Waiting on you</span>
  {#each request.questions as question (question.id)}
    <fieldset disabled={!pending}>
      <legend>{question.header || question.question}</legend>
      {#if question.header && question.question !== question.header}<p>{question.question}</p>{/if}
      {#if question.options?.length}
        <div class="options">
          {#each question.options as option (option.label)}
            <button
              type="button"
              class={{ chosen: answers[question.id] === option.label }}
              aria-pressed={answers[question.id] === option.label}
              onclick={() => (answers[question.id] = option.label)}
            >
              {option.label}
              {#if option.description}<span class="description">{option.description}</span>{/if}
            </button>
          {/each}
        </div>
      {:else}
        <input
          type={question.isSecret ? "password" : "text"}
          aria-label={question.question}
          placeholder="Your answer"
          bind:value={answers[question.id]}
        />
      {/if}
    </fieldset>
  {/each}
  {#if pending}
    <button class="send" type="submit" disabled={!complete}>Send answer</button>
  {:else}
    <p>Answered</p>
  {/if}
</form>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 14px;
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

  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    padding: 0 0 var(--space-xs);
    font-size: var(--text-base);
    font-weight: 500;
  }

  p {
    margin: 0;
    color: var(--amber-text);
    font-size: var(--text-md);
  }

  .options {
    display: flex;
    flex-direction: column;
    gap: var(--space-xs);
  }

  .options button {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 14px;
    border: 0;
    border-radius: var(--radius-md);
    background: var(--amber-button);
    color: var(--text);
    font-size: var(--text-base);
    text-align: left;
    cursor: pointer;
  }

  .options .chosen {
    background: var(--green);
    color: var(--on-green);
  }

  .description {
    color: inherit;
    font-size: var(--text-sm);
    opacity: 0.8;
  }

  input {
    padding: 10px 14px;
    border: 0;
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text);
  }

  .send {
    height: var(--touch);
    border: 0;
    border-radius: var(--radius-full);
    background: var(--green);
    color: var(--on-green);
    font-size: var(--text-base);
    font-weight: 600;
    cursor: pointer;
  }

  .send:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
