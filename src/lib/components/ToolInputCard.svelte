<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";

  import type { Answer, FormField, ToolInput } from "../../../shared/api";

  interface Props {
    input: ToolInput;
    onAnswer: (answer: Answer) => Promise<void>;
  }

  const { input, onAnswer }: Props = $props();

  // Keyed by the tool's field names, which may be anything, so a Map rather than an object.
  // Seeded once: Chat makes a new card for each request.
  // svelte-ignore state_referenced_locally
  const values = new SvelteMap<string, string[]>(
    input.kind === "form" ? input.fields.map((field) => [field.name, field.initial ?? []]) : [],
  );
  const typed = new SvelteMap<string, string>();
  let opened = $state(false);
  let busy = $state(false);
  let error = $state("");

  const complete = $derived(
    input.kind === "link" ? opened : input.kind === "form" && input.fields.every((field) => !field.required || values.get(field.name)?.some((value) => value.trim())),
  );

  function choose(field: FormField, value: string) {
    const chosen = values.get(field.name) ?? [];
    typed.delete(field.name);
    if (field.type !== "multiple") values.set(field.name, [value]);
    else if (chosen.includes(value)) values.set(field.name, chosen.filter((v) => v !== value));
    else values.set(field.name, [...chosen, value]);
  }

  async function send(answer: Answer) {
    busy = true;
    error = "";
    try {
      await onAnswer(answer);
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't send the answer.";
      busy = false;
    }
  }

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!complete || busy) return;
    if (input.kind === "link") return send({ decision: "allow" });
    if (input.kind !== "form") return;
    // Leave out what wasn't answered; Anchor checks the rest against the request.
    const answered = input.fields.flatMap((field) => {
      const given = (values.get(field.name) ?? []).filter((value) => value.trim());
      return given.length ? [[field.name, given] as const] : [];
    });
    return send({ fields: Object.fromEntries(answered) });
  }
</script>

<form class="ask" aria-label="Tool request" onsubmit={submit} {@attach (node) => node.scrollIntoView({ block: "nearest" })}>
  <span class="label"><span class="dot"></span>Waiting on you</span>
  <p class="message"><strong>{input.tool}</strong> {input.message}</p>

  {#if input.kind === "form"}
    {#each input.fields as field (field.name)}
      <fieldset>
        <legend>{field.label}{field.required ? "" : " (optional)"}</legend>
        {#if field.description}<p>{field.description}</p>{/if}
        {#if field.options}
          {#if field.type === "multiple" && (field.min != null || field.max != null)}
            <p>Choose {field.min ?? 0} to {field.max ?? field.options.length}.</p>
          {/if}
          <div class="options">
            {#each field.options as option (option.value)}
              {@const chosen = values.get(field.name)?.includes(option.value)}
              <button type="button" class={{ chosen }} aria-pressed={chosen} onclick={() => choose(field, option.value)}>
                {option.label}
                {#if option.description}<span class="description">{option.description}</span>{/if}
              </button>
            {/each}
          </div>
        {/if}
        {#if !field.options || field.other}
          {@const numeric = field.type === "number" || field.type === "integer"}
          <input
            class="input"
            aria-label={field.label}
            type={numeric ? "number" : field.options || field.type === "date-time" ? "text" : field.type}
            step={numeric ? (field.type === "integer" ? 1 : "any") : undefined}
            min={numeric ? field.min : undefined}
            max={numeric ? field.max : undefined}
            minlength={numeric ? undefined : field.min}
            maxlength={numeric ? undefined : field.max}
            placeholder={field.type === "date-time" ? "YYYY-MM-DDThh:mm:ssZ" : field.options ? "Or type your answer" : "Your answer"}
            value={typed.get(field.name) ?? (field.options ? "" : field.initial?.[0] ?? "")}
            oninput={(e) => {
              typed.set(field.name, e.currentTarget.value);
              values.set(field.name, [e.currentTarget.value]);
            }}
          />
        {/if}
      </fieldset>
    {/each}
  {:else if input.kind === "link"}
    <code>{input.url}</code>
    <a class="open" href={input.url} target="_blank" rel="noopener noreferrer" onclick={() => (opened = true)}>Open link</a>
    <p>Come back here once you're done.</p>
  {:else}
    <p>This request can't be shown here. Answer it in Codex on your Mac, or decline it.</p>
  {/if}

  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="actions">
    {#if input.kind !== "unsupported"}
      <button class="button small green" type="submit" disabled={!complete || busy}>{input.kind === "link" ? "Continue" : "Send answer"}</button>
    {/if}
    <button class="button small quiet" type="button" disabled={busy} onclick={() => send({ decision: "deny" })}>Decline</button>
  </div>
  <button class="stop" type="button" disabled={busy} onclick={() => send({ decision: "stop" })}>Cancel the request</button>
</form>

<style>
  .description {
    display: block;
    font-size: var(--text-sm);
    opacity: 0.8;
  }

  .message {
    white-space: pre-wrap;
  }

  .message strong {
    color: var(--text);
    font-weight: 500;
  }

  .error {
    color: var(--red);
  }
</style>
