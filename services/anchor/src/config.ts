export const PORT = Number(process.env.ANCHOR_PORT ?? 8788);
export const ORBIT_URL = process.env.ANCHOR_ORBIT_URL ?? "";
export const AUTH_URL = process.env.AUTH_URL ?? "";
export const FORCE_LOGIN = process.env.ZANE_FORCE_LOGIN === "1";
export const CREDENTIALS_FILE = process.env.ZANE_CREDENTIALS_FILE ?? "";
