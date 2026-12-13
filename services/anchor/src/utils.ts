import { asRecord, type JsonObject } from "../../../shared/json";

export function extractThreadId(message: JsonObject): string | null {
  const params = asRecord(message.params);
  const result = asRecord(message.result);
  const threadFromParams = asRecord(params?.thread);
  const threadFromResult = asRecord(result?.thread);

  const candidates = [
    params?.taskId,
    params?.threadId,
    params?.thread_id,
    params?.conversationId,
    params?.conversation_id,
    result?.threadId,
    result?.thread_id,
    result?.conversationId,
    result?.conversation_id,
    threadFromParams?.id,
    threadFromResult?.id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
    if (typeof candidate === "number") return String(candidate);
  }

  return null;
}

export function getParamString(params: JsonObject | null, key: string): string {
  const value = params?.[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${key} is required`);
  }
  return value.trim();
}
