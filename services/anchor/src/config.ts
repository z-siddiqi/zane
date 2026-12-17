export const PORT = Number(process.env.ANCHOR_PORT ?? 8788);
/** Where the local server listens. 0.0.0.0 lets phones on your network connect in local mode. */
export const HOST = process.env.ANCHOR_HOST || "127.0.0.1";
/** Local mode's shared secret. Without it, the local socket accepts no one. */
export const TOKEN = process.env.ANCHOR_TOKEN ?? "";
export const ORBIT_URL = process.env.ANCHOR_ORBIT_URL ?? "";
export const AUTH_URL = process.env.AUTH_URL ?? "";

/** Where the macOS Keychain keeps this Mac's token, one per Orbit. */
export const KEYCHAIN_ITEM = { service: "zane-anchor", name: AUTH_URL };
