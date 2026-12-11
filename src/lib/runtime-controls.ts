import { codexInput } from "./codex-input";
import type { CollaborationMode, ModelOption, Personality, ReasoningEffort, SandboxMode, ThreadSettings } from "./types";

export const DEFAULT_SERVICE_TIER = "default";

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

export function formatRuntimeLabel(value: string): string {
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
  const options: RuntimeOption[] = [{ value: DEFAULT_SERVICE_TIER, label: "Standard" }];
  for (const tier of model?.serviceTiers ?? []) {
    if (tier.id === DEFAULT_SERVICE_TIER || options.some((option) => option.value === tier.id)) continue;
    options.push({
      value: tier.id,
      label: tier.name || formatRuntimeLabel(tier.id),
      description: tier.description,
    });
  }
  return options;
}

/** Settings the model can't use fall back to its defaults, so a model switch never sends a bad turn. */
export function normalizeSettings(settings: ThreadSettings, model: ModelOption | null): ThreadSettings {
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
    serviceTier: tiers.has(settings.serviceTier) ? settings.serviceTier : DEFAULT_SERVICE_TIER,
    personality: model.supportsPersonality ? settings.personality : "default",
  };
}

const SANDBOX_POLICY: Record<SandboxMode, string> = {
  "read-only": "readOnly",
  "workspace-write": "workspaceWrite",
  "danger-full-access": "dangerFullAccess",
};

/** `turn/start` params for a message sent with these settings. */
export function turnParams(
  threadId: string,
  text: string,
  settings: ThreadSettings,
  collaborationMode?: CollaborationMode,
  images: string[] = [],
): Record<string, unknown> {
  return {
    threadId,
    input: codexInput(text, images),
    ...(settings.model ? { model: settings.model } : {}),
    effort: settings.reasoningEffort,
    serviceTier: settings.serviceTier === DEFAULT_SERVICE_TIER ? null : settings.serviceTier,
    ...(settings.personality !== "default" ? { personality: settings.personality } : {}),
    sandboxPolicy: { type: SANDBOX_POLICY[settings.sandbox] },
    ...(collaborationMode ? { collaborationMode } : {}),
  };
}
