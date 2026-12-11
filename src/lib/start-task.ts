import { agentConfig, projectInstructions, type Target } from "./home";
import { messages } from "./messages.svelte";
import { models } from "./models.svelte";
import { normalizeSettings, turnParams } from "./runtime-controls";
import { threads } from "./threads.svelte";
import { tools } from "./tools.svelte";
import type { ThreadSettings } from "./types";

/** The new-task settings: the saved defaults with the options sheet's picks on top. */
export function taskSettings(picked: Partial<ThreadSettings>): ThreadSettings {
  const model = models.options.find((m) => m.value === (picked.model ?? models.defaultModel?.value)) ?? null;
  return normalizeSettings({ ...threads.getSettings(null), model: model?.value ?? "", ...picked }, model);
}

/** Starts a task for an agent or in a folder, then opens it. */
export async function startTask(target: Target, text: string, settings: ThreadSettings, images: string[] = []): Promise<void> {
  const collaborationMode = settings.model
    ? threads.resolveCollaborationMode(settings.mode, settings.model, settings.reasoningEffort)
    : undefined;
  if (target.agent) {
    // Without the tool list an agent would get every tool, so don't start.
    await tools.ready();
    if (tools.error) throw new Error(`Couldn't load tools: ${tools.error}`);
  }
  const threadId = await threads.start(target.path, {
    collaborationMode,
    serviceTier: settings.serviceTier,
    personality: settings.personality,
    sandbox: settings.sandbox,
    developerInstructions: target.project ? projectInstructions(target.project) : undefined,
    config: target.agent ? agentConfig(target.agent, tools.list, tools.appIds) : undefined,
  });
  messages.startTurn(threadId, text, turnParams(threadId, text, settings, collaborationMode, images));
}
