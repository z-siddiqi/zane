export interface Credentials {
  sessionToken: string;
}

export type OrbitPreflightResult =
  | { ok: true }
  | { ok: false; kind: "auth"; detail: string }
  | { ok: false; kind: "config"; detail: string }
  | { ok: false; kind: "network"; detail: string };
