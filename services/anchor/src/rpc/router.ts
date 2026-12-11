import type { JsonObject } from "../types";
import { asRecord } from "../utils";
import { handleListDirs } from "./fs";
import { handleAgentCreate, handleProjectsList } from "./projects";
import { handleImageRead, handleImageSave } from "./images";
import { handlers } from "../tasks";
import { handleToolsInstall, handleToolsList, handleToolsSearch } from "./tools";

export async function maybeHandleAnchorLocalRpc(message: JsonObject): Promise<JsonObject | null> {
  if (message.id == null || typeof message.method !== "string") return null;
  const id = message.id as number | string;
  const params = asRecord(message.params);

  if (message.method.startsWith("zane.")) {
    const handler = Object.hasOwn(handlers, message.method) ? handlers[message.method] : null;
    if (!handler) return { id, error: { code: -32601, message: `${message.method} isn't a Zane method` } };
    try {
      return { id, result: (await handler(params ?? {})) as JsonObject };
    } catch (err) {
      return { id, error: { code: -1, message: err instanceof Error ? err.message : "Request failed" } };
    }
  }
  if (message.method === "anchor.listDirs") {
    return handleListDirs(id, params);
  }
  if (message.method === "anchor.projects.list") {
    return handleProjectsList(id);
  }
  if (message.method === "anchor.agents.create") {
    return handleAgentCreate(id, params);
  }
  if (message.method === "anchor.images.save") {
    return handleImageSave(id, params);
  }
  if (message.method === "anchor.images.read") {
    return handleImageRead(id, params);
  }
  if (message.method === "anchor.tools.list") {
    return handleToolsList(id);
  }
  if (message.method === "anchor.tools.search") {
    return handleToolsSearch(id, params);
  }
  if (message.method === "anchor.tools.install") {
    return handleToolsInstall(id, params);
  }

  return null;
}
