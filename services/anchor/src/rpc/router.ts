import { asRecord, type JsonObject } from "../../../../shared/json";
import { listFolders } from "./fs";
import { readImage, saveImage } from "./images";
import { createAgent, listProjects } from "./projects";
import { installTool, searchTools, toolsList } from "./tools";

export type Handlers = Record<string, (params: JsonObject) => Promise<unknown>>;
export type AnswerClient = (message: JsonObject) => Promise<JsonObject | null>;

const local: Handlers = {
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
export function createRouter(methods: Handlers): AnswerClient {
  const handlers = { ...local, ...methods };
  return async (message) => {
    const { id } = message;
    if (typeof id !== "number" && typeof id !== "string") return null;
    const method = typeof message.method === "string" ? message.method : "";
    const handler = Object.hasOwn(handlers, method) ? handlers[method] : null;
    if (!handler) return { id, error: { code: -32601, message: `${method || "That"} isn't a Zane method` } };
    try {
      const result = await handler(asRecord(message.params) ?? {});
      return { id, result: result ?? {} };
    } catch (err) {
      return { id, error: { code: -1, message: err instanceof Error ? err.message : "Request failed" } };
    }
  };
}
