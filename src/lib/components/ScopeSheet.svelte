<script lang="ts">
  import { sheet } from "../sheet";
  import type { Scope } from "../home";
  import { projects } from "../projects.svelte";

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
</script>

<dialog tabindex="-1" {@attach sheet(open)} onclose={onClose} onclick={(e) => e.target === e.currentTarget && onClose()} aria-label="Show">
  <div class="body">
    {#each options as option (option.name)}
      <button class={["option", { picked: picked(option.scope) }]} type="button" aria-pressed={picked(option.scope)} onclick={() => onPick(option.scope)}>
        <span class="name">{option.name}</span>
        {#if picked(option.scope)}
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="5 12 10 17 19 7" /></svg>
        {/if}
      </button>
    {/each}
  </div>
</dialog>

<style>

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

  svg {
    width: 18px;
    height: 18px;
  }
</style>
