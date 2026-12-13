import { DEFAULT_OPTIONS } from "../../shared/api";
import type { ModelOption, Personality, ReasoningEffort, TaskOptions } from "./types";

export interface RuntimeOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

export const PERSONALITY_OPTIONS: RuntimeOption<Personality>[] = [
  { value: "default", label: "Default" },
  { value: "none", label: "None" },
  { value: "friendly", label: "Friendly" },
  { value: "pragmatic", label: "Pragmatic" },
];

const FALLBACK_REASONING_EFFORTS: ReasoningEffort[] = ["low", "medium", "high"];

function formatRuntimeLabel(value: string): string {
  const labels: Record<string, string> = {
    none: "None",
    minimal: "Minimal",
    low: "Low",
    medium: "Medium",
    high: "High",
    xhigh: "Extra high",
    max: "Max",
    ultra: "Ultra",
    persistent: "Persistent",
    priority: "Fast",
    fast: "Fast",
    flex: "Flex",
  };
  return labels[value.toLowerCase()] ?? value;
}

export function reasoningOptionsForModel(model: ModelOption | null): RuntimeOption<ReasoningEffort>[] {
  const efforts = model?.supportedReasoningEfforts?.length
    ? model.supportedReasoningEfforts
    : FALLBACK_REASONING_EFFORTS;
  return efforts.map((value) => ({ value, label: formatRuntimeLabel(value) }));
}

export function serviceTierOptionsForModel(model: ModelOption | null): RuntimeOption[] {
  const options: RuntimeOption[] = [{ value: DEFAULT_OPTIONS.serviceTier, label: "Standard" }];
  for (const tier of model?.serviceTiers ?? []) {
    if (options.some((option) => option.value === tier.id)) continue;
    options.push({
      value: tier.id,
      label: tier.name || formatRuntimeLabel(tier.id),
      description: tier.description,
    });
  }
  return options;
}

/** Settings the model can't use fall back to its defaults, so a model switch never sends a bad turn. */
function normalizeSettings(settings: TaskOptions, model: ModelOption | null): TaskOptions {
  if (!model) return settings;
  const efforts = model.supportedReasoningEfforts ?? [];
  const tiers = new Set(model.serviceTiers?.map((tier) => tier.id));
  return {
    ...settings,
    reasoningEffort: !efforts.length || efforts.includes(settings.reasoningEffort)
      ? settings.reasoningEffort
      : model.defaultReasoningEffort && efforts.includes(model.defaultReasoningEffort)
        ? model.defaultReasoningEffort
        : efforts[0],
    serviceTier: tiers.has(settings.serviceTier) ? settings.serviceTier : DEFAULT_OPTIONS.serviceTier,
    personality: model.supportsPersonality ? settings.personality : DEFAULT_OPTIONS.personality,
  };
}

/** Only a model switch can reset options the user didn't explicitly change. */
export function replyOptions(base: TaskOptions, picks: Partial<TaskOptions>, models: ModelOption[]): Partial<TaskOptions> {
  const options = { ...base, ...picks };
  const next = options.model === base.model
    ? options
    : normalizeSettings(options, models.find((model) => model.value === options.model) ?? null);
  const changes: Partial<TaskOptions> = { ...next };
  for (const key of Object.keys(next) as (keyof TaskOptions)[]) {
    if (next[key] === base[key]) delete changes[key];
  }
  return changes;
}

/** A new task's options: the model's defaults with the options sheet's picks on top. */
export function newTaskOptions(picked: Partial<TaskOptions>, models: ModelOption[], fallback: ModelOption | null): TaskOptions {
  const model = models.find((m) => m.value === (picked.model ?? fallback?.value)) ?? null;
  return normalizeSettings({ ...DEFAULT_OPTIONS, model: model?.value ?? "", ...picked }, model);
}
