import { asRecord, type JsonObject } from "../../../shared/json";

export function extractThreadId(message: JsonObject): string | null {
  const params = asRecord(message.params);
  const candidates = [
    params?.taskId,
    params?.threadId,
    params?.thread_id,
    params?.conversationId,
    params?.conversation_id,
    asRecord(params?.thread)?.id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
    if (typeof candidate === "number") return String(candidate);
  }

  return null;
}
