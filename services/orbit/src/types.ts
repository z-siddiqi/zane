import type { OrbitRelay } from "./relay/orbit-relay-do";

export type Role = "client" | "anchor";

export interface Env {
  BETTER_AUTH_SECRET: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  DB: D1Database;
  ORBIT_DO: DurableObjectNamespace<OrbitRelay>;
}
