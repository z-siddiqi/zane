<script lang="ts">
  import { inScope, loudest, type Scope } from "../home";
  import { projects } from "../projects.svelte";
  import { tasks } from "../tasks.svelte";

  interface Props {
    open: boolean;
    scope: Scope;
    onClose: () => void;
    onPick: (scope: Scope) => void;
  }

  const { open, scope, onClose, onPick }: Props = $props();

  const options = $derived<{ scope: Scope; name: string }[]>([
    { scope: "all", name: "Everything" },
    ...projects.list.map((project) => ({ scope: project, name: project.name })),
    { scope: "other", name: "Other folders" },
  ]);
  const picked = (option: Scope) => (typeof option === "string" ? option === scope : typeof scope !== "string" && option.path === scope.path);
  /** Dots only for projects: Everything would just repeat them. */
  const state = (option: Scope) => (option === "all" ? "idle" : loudest(tasks.list.filter((t) => inScope(t, option, projects.list))));
  const STATE_LABELS = { waiting: "waiting on you", working: "working", idle: "" } as const;

  function sheet(dialog: HTMLDialogElement) {
    if (open && !dialog.open) {
      dialog.showModal();
      // Focus the sheet, not its first button, so Safari draws no focus ring on open.
      dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  }
</script>

<dialog tabindex="-1" {@attach sheet} onclose={onClose} onclick={(e) => e.target === e.currentTarget && onClose()} aria-label="Show">
  <div class="body">
    {#each options as option (option.name)}
      {@const s = state(option.scope)}
      <button class={["option", { picked: picked(option.scope) }]} type="button" aria-pressed={picked(option.scope)} onclick={() => onPick(option.scope)}>
        <span class="name">{option.name}</span>
        {#if s !== "idle"}<span class={["dot", s]} role="img" aria-label={STATE_LABELS[s]}></span>{/if}
        {#if picked(option.scope)}
          <svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="5 12 10 17 19 7" /></svg>
        {/if}
      </button>
    {/each}
  </div>
</dialog>

<style>
  dialog {
    width: min(100%, var(--app-max-width));
    max-width: 100%;
    max-height: 80vh;
    margin: auto auto 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-xl) var(--radius-xl) 0 0;
    background: var(--surface);
    color: var(--text);
  }

  dialog:focus {
    outline: none;
  }

  dialog::backdrop {
    background: rgba(0, 0, 0, 0.5);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-md) 12px calc(var(--space-md) + env(safe-area-inset-bottom));
  }

  .option {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-lg);
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: var(--text-lg);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }

  .picked {
    background: var(--surface-2);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .dot {
    width: 8px;
    height: 8px;
    flex-shrink: 0;
    border-radius: var(--radius-full);
  }

  .waiting {
    background: var(--amber);
  }

  .working {
    background: var(--green);
    box-shadow: 0 0 0 4px var(--green-surface);
  }

  svg {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
