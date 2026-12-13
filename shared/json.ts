export type JsonObject = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown): JsonObject | null {
  return isRecord(value) ? value : null;
}

export function parseJsonMessage(payload: string): JsonObject | null {
  try {
    return asRecord(JSON.parse(payload));
  } catch {
    return null;
  }
}
