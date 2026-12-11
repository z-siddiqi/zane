import type { JsonObject } from "../types";

/**
 * The Codex methods the web app calls. Anything else from a client (fs/*, command/exec,
 * config writes…) would act on the Mac with no task and no approval, so it never reaches Codex.
 */
const CLIENT_METHODS = new Set([
  "thread/list",
  "thread/turns/list",
  "thread/start",
  "thread/resume",
  "thread/fork",
  "turn/start",
  "turn/steer",
  "turn/interrupt",
  "skills/list",
  "model/list",
  "collaborationMode/list",
  "account/read",
  "account/usage/read",
  "account/rateLimits/read",
  "account/rateLimitResetCredit/consume",
]);

/** Replies to Codex's own requests (approvals, questions) carry an id and no method, so they pass. */
export function allowedFromClient(message: JsonObject): boolean {
  return typeof message.method !== "string" || CLIENT_METHODS.has(message.method);
}

/** The error a refused request gets back; refused notifications get nothing. */
export function refusal(message: JsonObject): JsonObject | null {
  if (!("id" in message)) return null;
  return { id: message.id ?? null, error: { code: -32601, message: `${String(message.method)} isn't available from Zane` } };
}
