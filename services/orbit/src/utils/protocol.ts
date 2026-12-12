export function parseJsonMessage(payload: string): Record<string, unknown> | null {
  const trimmed = payload.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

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
