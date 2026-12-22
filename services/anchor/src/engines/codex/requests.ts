import type { Answer, Request } from "../../../../../shared/api";
import { isRecord, list, str, type JsonObject as Json } from "../../../../../shared/json";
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
      access: accessOf(params),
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

const PLACES: Record<string, string> = { root: "the whole disk", project_roots: "the project", tmpdir: "temporary files", slash_tmp: "/tmp" };

function accessOf(params: Json): string[] {
  const { networkApprovalContext: site, grantRoot } = params;
  const { network, fileSystem } = [params.permissions, params.additionalPermissions].find(isRecord) ?? {};
  const files = isRecord(fileSystem) ? list(fileSystem.entries) : [];
  return [
    ...(isRecord(site) ? [`Connect to ${str(site.host)}`] : []),
    ...(isRecord(network) && network.enabled ? ["Use the network"] : []),
    ...(grantRoot ? [`Write to ${str(grantRoot)}`] : []),
    ...files.map(({ access, path }) => {
      const place = isRecord(path) ? path : {};
      const special = isRecord(place.value) ? place.value : {};
      const name = str(place.path) || str(place.pattern)
        || [PLACES[str(special.kind)] ?? (str(special.path) || str(special.kind)), str(special.subpath)].filter(Boolean).join("/");
      return `${{ write: "Write to", deny: "No access to" }[str(access)] ?? "Read"} ${name}`;
    }),
  ];
}
