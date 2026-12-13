import { asRecord } from "../../../../shared/json";

/** The task a Zane message is about. */
export function extractTaskId(message: Record<string, unknown>): string | null {
  const taskId = asRecord(message.params)?.taskId;
  return typeof taskId === "string" && taskId ? taskId : null;
}

export function extractMethod(message: Record<string, unknown>): string | null {
  const method = message.method;
  if (typeof method === "string" && method.trim()) return method;
  const type = message.type;
  if (typeof type === "string" && type.trim()) return type;
  return null;
}
