<script lang="ts">
  import type { Request } from "../../../shared/api";

  interface Props {
    request: Required<Pick<Request, "questions">>;
    onAnswer: (answers: Record<string, string[]>) => void;
  }

  const { request, onAnswer }: Props = $props();

  // One answer per question: a chosen option's label, or typed text.
  const answers = $state<Record<string, string>>({});
  const complete = $derived(request.questions.every((q) => answers[q.id]?.trim()));

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!complete) return;
    onAnswer(Object.fromEntries(request.questions.map((q) => [q.id, [answers[q.id].trim()]])));
  }
</script>

<form class="ask" aria-label="Question" onsubmit={submit}>
  <span class="label"><span class="dot"></span>Waiting on you</span>
  {#each request.questions as question (question.id)}
    <fieldset>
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
          class="input"
          type={question.isSecret ? "password" : "text"}
          aria-label={question.question}
          placeholder="Your answer"
          bind:value={answers[question.id]}
        />
      {/if}
    </fieldset>
  {/each}
  <div class="actions">
    <button class="button small green" type="submit" disabled={!complete}>Send answer</button>
  </div>
</form>

<style>
  .options button {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .description {
    font-size: var(--text-sm);
    opacity: 0.8;
  }
</style>
