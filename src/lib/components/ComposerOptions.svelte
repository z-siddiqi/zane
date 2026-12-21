<script lang="ts">
  import { sheet } from "../sheet";
  import {
    PERSONALITY_OPTIONS,
    reasoningOptionsForModel,
    serviceTierOptionsForModel,
    type RuntimeOption,
  } from "../runtime-controls";
  import type { ModelOption, TaskOptions } from "../../../shared/api";

  interface Props {
    open: boolean;
    settings: TaskOptions;
    models: ModelOption[];
    onChange: (update: Partial<TaskOptions>) => void;
    onClose: () => void;
  }

  const { open, settings, models, onChange, onClose }: Props = $props();

  const model = $derived(models.find((m) => m.value === settings.model) ?? null);
  const tiers = $derived(serviceTierOptionsForModel(model));
  const modes: RuntimeOption<TaskOptions["mode"]>[] = [
    { value: "code", label: "Code" },
    { value: "plan", label: "Plan" },
  ];
  const access: RuntimeOption<TaskOptions["sandbox"]>[] = [
    { value: "read-only", label: "Read only" },
    { value: "workspace-write", label: "Workspace" },
  ];
</script>

{#snippet choice<T extends string>(title: string, options: RuntimeOption<T>[], value: T, pick: (value: T) => void)}
  <fieldset>
    <legend>{title}</legend>
    <div class="segments">
      {#each options as option (option.value)}
        <button type="button" class="button compact quiet" aria-pressed={option.value === value} onclick={() => pick(option.value)}>
          {option.label}
        </button>
      {/each}
    </div>
  </fieldset>
{/snippet}

<dialog {@attach sheet(open)} onclose={onClose} aria-label="Task options">
  <div class="body">
    {#if models.length}
      <fieldset>
        <legend>Model</legend>
        <div class="models">
          {#each models as option (option.value)}
            <button type="button" class="button compact secondary" aria-pressed={option.value === settings.model} onclick={() => onChange({ model: option.value })}>
              {option.label}
            </button>
          {/each}
        </div>
      </fieldset>
    {/if}
    {@render choice("Effort", reasoningOptionsForModel(model), settings.reasoningEffort, (reasoningEffort) => onChange({ reasoningEffort }))}
    {#if tiers.length > 1}
      {@render choice("Speed", tiers, settings.serviceTier, (serviceTier) => onChange({ serviceTier }))}
    {/if}
    {#if model?.supportsPersonality}
      {@render choice("Personality", PERSONALITY_OPTIONS, settings.personality, (personality) => onChange({ personality }))}
    {/if}
    {@render choice("Mode", modes, settings.mode, (mode) => onChange({ mode }))}
    {@render choice("Access", access, settings.sandbox, (sandbox) => onChange({ sandbox }))}
    <button type="button" class="button small" onclick={onClose}>Done</button>
  </div>
</dialog>

<style>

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

  .models {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }
</style>
