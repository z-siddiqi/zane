export const PORT = Number(process.env.ANCHOR_PORT ?? 8788);
export const ORBIT_URL = process.env.ANCHOR_ORBIT_URL ?? "";
export const AUTH_URL = process.env.AUTH_URL ?? "";
export const FORCE_LOGIN = process.env.ZANE_FORCE_LOGIN === "1";
export const CREDENTIALS_FILE = process.env.ZANE_CREDENTIALS_FILE ?? "";

/** Anchor's Better Auth session token, from device login. Sent to Orbit as a bearer. */
export let sessionToken = "";

export function setSessionToken(token: string): void {
  sessionToken = token;
}

/** Headers that authenticate Anchor's requests and WebSocket to Orbit. */
export function orbitAuthHeaders(): Record<string, string> {
  return sessionToken ? { authorization: `Bearer ${sessionToken}` } : {};
}
