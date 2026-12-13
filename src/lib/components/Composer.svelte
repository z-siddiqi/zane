<script lang="ts">
  import { onDestroy, type Snippet } from "svelte";

  import { findTrigger, insertFile } from "../composer";
  import { DeliveryUnknownError } from "../socket.svelte";
  import { savePhoto } from "../images";
  import type { Skill } from "../types";

  interface Props {
    label: string;
    placeholder: string;
    /** Extra condition for sending, such as Home needing a repo. */
    ready?: boolean;
    /** A turn is running: an empty composer offers Stop. */
    running?: boolean;
    skills?: Skill[];
    searchFiles?: (query: string) => Promise<string[]>;
    /** `images` are the photos' paths on the Mac. */
    onSend: (text: string, images: string[]) => Promise<void>;
    onStop?: () => void;
    onOptions: () => void;
    /** Home's "To" picker: gets a row of its own above the text box, beside the options button. */
    chip?: Snippet;
  }

  const { label, placeholder, ready = true, running = false, skills = [], searchFiles, onSend, onStop, onOptions, chip }: Props = $props();

  let text = $state("");
  let cursor = $state(0);
  let files = $state<string[]>([]);
  let active = $state(0);
  let input: HTMLTextAreaElement | undefined = $state();
  /** Picked photos: a preview straight away, the Mac path once saved there. */
  let photos = $state<{ preview: string; path: string | null }[]>([]);
  let sending = $state(false);
  let sendError = $state<string | null>(null);
  let photoError = $state<string | null>(null);

  const trigger = $derived(findTrigger(text, cursor));
  const suggestions = $derived.by(() => {
    if (trigger?.kind === "skill") {
      return skills.filter((s) => s.name.toLowerCase().includes(trigger.query.toLowerCase())).slice(0, 6).map((s) => s.name);
    }
    return trigger?.kind === "file" ? files : [];
  });
  const canSend = $derived(!sending && ready && (text.trim().length > 0 || photos.length > 0) && photos.every((p) => p.path));

  async function lookUpFiles(query: string) {
    const found = (await searchFiles?.(query).catch(() => [])) ?? [];
    if (trigger?.kind === "file" && trigger.query === query) files = found.slice(0, 6);
  }

  function handleInput() {
    cursor = input?.selectionStart ?? text.length;
    active = 0;
    const next = findTrigger(text, cursor);
    if (next?.kind === "file") void lookUpFiles(next.query);
  }

  function choose(value: string) {
    text = trigger?.kind === "skill" ? `/${value} ` : insertFile(text, cursor, value);
    cursor = text.length;
    input?.focus();
  }

  function pick(e: Event & { currentTarget: HTMLInputElement }) {
    photoError = null;
    for (const file of e.currentTarget.files ?? []) {
      const photo = { preview: URL.createObjectURL(file), path: null as string | null };
      photos.push(photo);
      savePhoto(file)
        .then((path) => {
          const saved = photos.find((p) => p.preview === photo.preview);
          if (saved) saved.path = path;
        })
        .catch((err) => {
          photoError = err instanceof Error ? err.message : "Couldn't send the photo.";
          remove(photo.preview);
        });
    }
    e.currentTarget.value = "";
  }

  function remove(preview: string) {
    URL.revokeObjectURL(preview);
    photos = photos.filter((p) => p.preview !== preview);
  }

  onDestroy(() => {
    for (const photo of photos) URL.revokeObjectURL(photo.preview);
  });

  async function send() {
    if (!canSend) return;
    const draft = text;
    const attached = photos.slice();
    sending = true;
    sendError = null;
    try {
      await onSend(draft.trim(), attached.flatMap((photo) => photo.path ?? []));
      // Preserve edits and photos added while the request was in flight.
      if (text === draft) {
        text = "";
        cursor = 0;
      }
      for (const photo of attached) remove(photo.preview);
    } catch (err) {
      sendError = err instanceof DeliveryUnknownError
        ? "Delivery uncertain. Check the task before sending again."
        : err instanceof Error ? err.message : "Couldn't send that.";
    } finally {
      sending = false;
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (suggestions.length) {
      const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (move) {
        e.preventDefault();
        active = (active + move + suggestions.length) % suggestions.length;
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        choose(suggestions[active]);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }
</script>

<form class="composer" onsubmit={(e) => { e.preventDefault(); send(); }}>
  {#if sendError}<p class="photo-error" role="alert">{sendError}</p>{/if}
  {#if suggestions.length}
    <ul class="suggestions" role="listbox" aria-label="Suggestions">
      {#each suggestions as value, i (value)}
        <li role="option" aria-selected={i === active}>
          <button type="button" class={{ active: i === active }} onclick={() => choose(value)}>
            {trigger?.kind === "skill" ? "/" : "@"}{value}
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  {#snippet options()}
    <button type="button" class="round quiet" aria-label="Task options" onclick={onOptions}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="17" x2="20" y2="17" /><circle cx="9" cy="7" r="2.2" /><circle cx="15" cy="17" r="2.2" /></svg>
    </button>
  {/snippet}

  <div class={["pill", { stacked: !!chip || photos.length > 0 }]}>
    {#if chip}
      <div class="top">
        {@render chip()}
        {@render options()}
      </div>
    {/if}
    {#if photos.length || photoError}
      <div class="photos">
        {#each photos as photo (photo.preview)}
          <button type="button" class={["photo", { saving: !photo.path }]} aria-label="Remove photo" onclick={() => remove(photo.preview)}>
            <img src={photo.preview} alt="" />
          </button>
        {/each}
        {#if photoError}<span class="photo-error">{photoError}</span>{/if}
      </div>
    {/if}
    <div class="row">
      <label class="round quiet attach" aria-label="Add photos">
        <input type="file" accept="image/*" multiple onchange={pick} />
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><polyline points="21 16 15.5 11 6 19" /></svg>
      </label>
      <label class="visually-hidden" for="composer-input">{label}</label>
      <textarea
        id="composer-input"
        bind:this={input}
        bind:value={text}
        oninput={handleInput}
        onclick={handleInput}
        onkeydown={handleKeydown}
        {placeholder}
        rows="1"
      ></textarea>
      {#if !chip}{@render options()}{/if}
      {#if running && !text.trim() && onStop}
        <button type="button" class="round stop" aria-label="Stop" onclick={onStop}><span></span></button>
      {:else}
        <button type="submit" class="round send" aria-label="Send" disabled={!canSend}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5" /><polyline points="6 11 12 5 18 11" /></svg>
        </button>
      {/if}
    </div>
  </div>
</form>

<style>
  .composer {
    position: relative;
  }

  .pill {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 6px 6px var(--space-md);
    border-radius: var(--radius-full);
    background: var(--surface);
  }

  .stacked {
    padding-left: var(--space-sm);
    border-radius: var(--radius-xl);
  }

  .top,
  .row {
    display: flex;
    align-items: flex-end;
    gap: var(--space-sm);
  }

  .top {
    align-items: center;
    gap: var(--space-xs);
  }

  .stacked textarea {
    padding-left: var(--space-sm);
  }

  textarea {
    flex: 1;
    min-width: 0;
    align-self: center;
    max-height: 9rem;
    field-sizing: content;
    resize: none;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--text);
    font-size: var(--text-lg);
    line-height: 1.4;
  }

  textarea::placeholder {
    color: var(--muted);
  }

  .round {
    width: var(--touch);
    height: var(--touch);
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: var(--radius-full);
    cursor: pointer;
  }

  .round svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .quiet {
    background: transparent;
    color: var(--muted);
  }

  .send {
    background: var(--green);
    color: var(--on-green);
  }

  .send:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .attach {
    margin-left: calc(-1 * var(--space-sm));
  }

  .attach input {
    display: none;
  }

  .photos {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs);
    padding: var(--space-xs) 0;
  }

  .photo {
    padding: 0;
    border: 0;
    border-radius: var(--radius-md);
    overflow: hidden;
    cursor: pointer;
  }

  .photo img {
    display: block;
    width: 56px;
    height: 56px;
    object-fit: cover;
  }

  .saving {
    opacity: 0.5;
  }

  .photo-error {
    color: var(--red);
    font-size: var(--text-sm);
  }

  .stop {
    background: var(--red-surface);
  }

  .stop span {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    background: var(--red);
  }

  .suggestions {
    position: absolute;
    inset: auto 0 calc(100% + var(--space-sm));
    margin: 0;
    padding: var(--space-xs);
    list-style: none;
    border-radius: var(--radius-lg);
    background: var(--surface);
    box-shadow: var(--shadow-popover);
  }

  .suggestions button {
    width: 100%;
    padding: var(--space-sm) var(--space-md);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text);
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .suggestions .active {
    background: var(--surface-2);
  }
</style>
