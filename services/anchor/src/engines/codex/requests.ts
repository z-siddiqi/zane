import type { Answer, Request } from "../../../../../shared/api";
import { isRecord, str, type JsonObject as Json } from "../../../../../shared/json";
import { toolAnswer, toolInput } from "./elicitation";
import { unwrapShell } from "./items";
import { blockingAnswer, blockingForm } from "./questions";

const APPROVALS: Record<string, string> = {
  "item/fileChange/requestApproval": "File change requires approval",
  "item/commandExecution/requestApproval": "Command execution requires approval",
  "item/permissions/requestApproval": "Additional permissions required",
};

/** A Codex request the user must answer, or null if it isn't one. */
export function requestFrom(method: string, rpcId: string | number, params: Json): Request | null {
  const id = `request-${str(params.approvalId) || str(params.itemId) || String(rpcId)}`;
  const messageId = str(params.itemId) || undefined;
  if (method === "item/tool/requestUserInput") return { id, messageId, input: blockingForm(params) ?? undefined };
  if (method === "mcpServer/elicitation/request") return { id, messageId, input: toolInput(params) };
  if (!APPROVALS[method]) return null;
  return {
    id,
    messageId,
    approval: {
      description: str(params.reason) || APPROVALS[method],
      command: unwrapShell(str(params.command)) || undefined,
      grantRoot: str(params.grantRoot) || undefined,
    },
  };
}

/** The reply Codex expects for `answer` to a request made with `method`. */
export function answerResult(method: string, params: Json, answer: Answer): Json {
  if (method === "mcpServer/elicitation/request") return toolAnswer(params, answer);
  if (method === "item/tool/requestUserInput") return blockingAnswer("fields" in answer ? answer.fields : {});
  if ("fields" in answer) throw new Error("This request doesn't take form answers.");
  const allow = answer.decision === "allow" || answer.decision === "allowAlways";
  const always = answer.decision === "allowAlways";
  if (method === "item/permissions/requestApproval") {
    const requested = isRecord(params.permissions) ? params.permissions : {};
    const granted = allow ? { ...(isRecord(requested.network) ? { network: requested.network } : {}), ...(isRecord(requested.fileSystem) ? { fileSystem: requested.fileSystem } : {}) } : {};
    return { permissions: granted, scope: always ? "session" : "turn" };
  }
  return { decision: allow ? (always ? "acceptForSession" : "accept") : answer.decision === "stop" ? "cancel" : "decline" };
}
