import type { AuthEnv } from "./env";
import { base64UrlEncode } from "./utils";

export const DEVICE_CODE_TTL_MS = 10 * 60 * 1000;

const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type DeviceCodeStatus = "pending" | "authorised";

function generateUserCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const code = Array.from(bytes, (byte) => USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length]).join("");
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function generateDeviceCode(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

// The device code is a bearer secret until exchanged, so only its hash is stored.
async function hashDeviceCode(deviceCode: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceCode));
  return base64UrlEncode(new Uint8Array(digest));
}

export async function createDeviceCode(env: AuthEnv): Promise<{ deviceCode: string; userCode: string }> {
  const deviceCode = generateDeviceCode();
  const userCode = generateUserCode();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM device_codes WHERE expires_at <= ?").bind(now),
    env.DB.prepare(
      "INSERT INTO device_codes (device_code_hash, user_code, status, expires_at) VALUES (?, ?, 'pending', ?)"
    ).bind(await hashDeviceCode(deviceCode), userCode, now + DEVICE_CODE_TTL_MS),
  ]);
  return { deviceCode, userCode };
}

/** Null when the code is unknown or expired. */
export async function pollDeviceCode(env: AuthEnv, deviceCode: string): Promise<DeviceCodeStatus | null> {
  const row = await env.DB.prepare("SELECT status FROM device_codes WHERE device_code_hash = ? AND expires_at > ?")
    .bind(await hashDeviceCode(deviceCode), Date.now())
    .first<{ status: DeviceCodeStatus }>();
  return row?.status ?? null;
}

/** Authorises a pending, unexpired code for the user. False if there is no such code. */
export async function authoriseDeviceCode(env: AuthEnv, userCode: string, userId: string): Promise<boolean> {
  const result = await env.DB.prepare(
    "UPDATE device_codes SET status = 'authorised', user_id = ? WHERE user_code = ? AND status = 'pending' AND expires_at > ?"
  )
    .bind(userId, userCode, Date.now())
    .run();
  return result.meta.changes === 1;
}

/** Exchanges an authorised code for its user id, at most once. */
export async function consumeDeviceCode(env: AuthEnv, deviceCode: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "DELETE FROM device_codes WHERE device_code_hash = ? AND status = 'authorised' AND expires_at > ? RETURNING user_id"
  )
    .bind(await hashDeviceCode(deviceCode), Date.now())
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}
