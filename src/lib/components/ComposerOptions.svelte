<script lang="ts">
  import {
    PERSONALITY_OPTIONS,
    reasoningOptionsForModel,
    serviceTierOptionsForModel,
    type RuntimeOption,
  } from "../runtime-controls";
  import type { ModelOption, ThreadSettings } from "../types";

  interface Props {
    open: boolean;
    settings: ThreadSettings;
    models: ModelOption[];
    onChange: (update: Partial<ThreadSettings>) => void;
    onClose: () => void;
  }

  const { open, settings, models, onChange, onClose }: Props = $props();

  const model = $derived(models.find((m) => m.value === settings.model) ?? null);
  const modes: RuntimeOption<ThreadSettings["mode"]>[] = [
    { value: "code", label: "Code" },
    { value: "plan", label: "Plan" },
  ];
  const access: RuntimeOption<ThreadSettings["sandbox"]>[] = [
    { value: "read-only", label: "Read only" },
    { value: "workspace-write", label: "Workspace" },
    { value: "danger-full-access", label: "Full" },
  ];

  // The native dialog gives focus trapping, Escape and a backdrop for free.
  function sheet(dialog: HTMLDialogElement) {
    if (open && !dialog.open) {
      dialog.showModal();
      // Focus the sheet, not its first button, so Safari draws no focus ring on open.
      dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  }
</script>

{#snippet choice<T extends string>(title: string, options: RuntimeOption<T>[], value: T, pick: (value: T) => void)}
  <fieldset>
    <legend>{title}</legend>
    <div class="segments">
      {#each options as option (option.value)}
        <button type="button" class={{ on: option.value === value }} aria-pressed={option.value === value} onclick={() => pick(option.value)}>
          {option.label}
        </button>
      {/each}
    </div>
  </fieldset>
{/snippet}

<dialog tabindex="-1" {@attach sheet} onclose={onClose} onclick={(e) => e.target === e.currentTarget && onClose()} aria-label="Task options">
  <div class="body">
    {#if models.length}
      <fieldset>
        <legend>Model</legend>
        <div class="models">
          {#each models as option (option.value)}
            <button type="button" class={{ on: option.value === settings.model }} aria-pressed={option.value === settings.model} onclick={() => onChange({ model: option.value })}>
              {option.label}
            </button>
          {/each}
        </div>
      </fieldset>
    {/if}
    {@render choice("Effort", reasoningOptionsForModel(model), settings.reasoningEffort, (reasoningEffort) => onChange({ reasoningEffort }))}
    {#if serviceTierOptionsForModel(model).length > 1}
      {@render choice("Speed", serviceTierOptionsForModel(model), settings.serviceTier, (serviceTier) => onChange({ serviceTier }))}
    {/if}
    {#if model?.supportsPersonality}
      {@render choice("Personality", PERSONALITY_OPTIONS, settings.personality, (personality) => onChange({ personality }))}
    {/if}
    {@render choice("Mode", modes, settings.mode, (mode) => onChange({ mode }))}
    {@render choice("Access", access, settings.sandbox, (sandbox) => onChange({ sandbox }))}
    <button type="button" class="done" onclick={onClose}>Done</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(100%, var(--app-max-width));
    max-width: 100%;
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
    gap: var(--space-lg);
    padding: var(--space-lg) var(--space-md) calc(var(--space-md) + env(safe-area-inset-bottom));
  }

  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    padding: 0 0 var(--space-sm);
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 500;
  }

  .segments {
    display: flex;
    gap: var(--space-xs);
    padding: var(--space-xs);
    border-radius: var(--radius-full);
    background: var(--bg);
  }

  .models {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }

  button {
    min-height: 36px;
    padding: 0 var(--space-md);
    border: 0;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--muted);
    font-size: var(--text-md);
    cursor: pointer;
  }

  .segments button {
    flex: 1;
  }

  .models button {
    background: var(--bg);
  }

  button.on {
    background: var(--surface-2);
    color: var(--text);
    font-weight: 500;
  }

  .done {
    min-height: var(--touch);
    background: var(--text);
    color: var(--bg);
    font-size: var(--text-base);
    font-weight: 600;
  }
</style>
