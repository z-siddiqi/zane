export interface WsClient {
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

export type JsonObject = Record<string, unknown>;

export interface Credentials {
  sessionToken: string;
}

export type OrbitPreflightResult =
  | { ok: true }
  | { ok: false; kind: "auth"; detail: string }
  | { ok: false; kind: "config"; detail: string }
  | { ok: false; kind: "network"; detail: string };
