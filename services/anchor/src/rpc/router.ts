import { asRecord, type JsonObject } from "../../../../shared/json";
import { listFolders } from "./fs";
import { readImage, saveImage } from "./images";
import { methods, type Handlers, type Method } from "./methods";
import { createAgent, listProjects } from "./projects";
import { installTool, searchTools, toolsList } from "./tools";

export type { Handlers };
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

/** Answers a phone. Phones speak only Zane methods, with checked params; Codex is never reachable from one. */
export function createRouter(handlers: Handlers): AnswerClient {
  const all: Handlers = { ...local, ...handlers };
  return async (message) => {
    const { id } = message;
    if (typeof id !== "number" && typeof id !== "string") return null;
    const method = (typeof message.method === "string" ? message.method : "") as Method;
    const handler = Object.hasOwn(methods, method) ? (all[method] as ((params: unknown) => Promise<unknown>) | undefined) : undefined;
    if (!handler) return { id, error: { code: -32601, message: `${method || "That"} isn't a Zane method` } };
    const params = methods[method].safeParse(asRecord(message.params) ?? {});
    if (!params.success) {
      const issue = params.error.issues[0];
      return { id, error: { code: -32602, message: `${issue.path.join(".") || "params"}: ${issue.message}` } };
    }
    try {
      return { id, result: (await handler(params.data)) ?? {} };
    } catch (err) {
      return { id, error: { code: -1, message: err instanceof Error ? err.message : "Request failed" } };
    }
  };
}
