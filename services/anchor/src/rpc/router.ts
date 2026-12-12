import { handlers as schedules } from "../schedules";
import { handlers as tasks } from "../tasks";
import type { JsonObject } from "../types";
import { asRecord } from "../utils";
import { listFolders } from "./fs";
import { readImage, saveImage } from "./images";
import { createAgent, listProjects } from "./projects";
import { installTool, searchTools, toolsList } from "./tools";

type Handler = (params: JsonObject) => Promise<unknown>;

const local: Record<string, Handler> = {
  "zane.folders.list": listFolders,
  "zane.projects.list": listProjects,
  "zane.agents.create": createAgent,
  "zane.images.save": saveImage,
  "zane.images.read": readImage,
  "zane.tools.list": toolsList,
  "zane.tools.search": searchTools,
  "zane.tools.install": installTool,
};

/** Answers a phone. Phones speak only Zane methods; Codex is never reachable from one. */
export async function answerClient(message: JsonObject): Promise<JsonObject | null> {
  if (message.id == null) return null;
  const id = message.id as number | string;
  const method = typeof message.method === "string" ? message.method : "";
  const handler = [local, tasks, schedules].find((methods) => Object.hasOwn(methods, method))?.[method] ?? null;
  if (!handler) return { id, error: { code: -32601, message: `${method || "That"} isn't a Zane method` } };
  try {
    return { id, result: ((await handler(asRecord(message.params) ?? {})) ?? {}) as JsonObject };
  } catch (err) {
    return { id, error: { code: -1, message: err instanceof Error ? err.message : "Request failed" } };
  }
}
