import { bytesToBase64url } from "../../../shared/base64url";
import type { Env, Role } from "./types";

const MAC_LIFETIME = 90 * 24 * 60 * 60 * 1000;

/** Mac tokens are random, so a plain hash is enough to keep the database from holding usable ones. */
async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return bytesToBase64url(new Uint8Array(digest));
}

/** Creates a Mac's credential and returns its token, which can't be read again. */
export async function issueMac(db: D1Database, userId: string, name: string): Promise<string> {
  const token = `zane_mac_${bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)))}`;
  const now = Date.now();
  await db.prepare("INSERT INTO mac (id, userId, name, tokenHash, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), userId, name, await hashToken(token), new Date(now).toISOString(), new Date(now + MAC_LIFETIME).toISOString())
    .run();
  return token;
}

/** The Mac whose token a request carries. */
export async function findMac(db: D1Database, headers: Headers | undefined): Promise<{ id: string; userId: string } | null> {
  const token = headers?.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  return db.prepare("SELECT id, userId FROM mac WHERE tokenHash = ? AND expiresAt > ?")
    .bind(await hashToken(token), new Date().toISOString())
    .first<{ id: string; userId: string }>();
}

/** When a socket's session or Mac expires, or null if it no longer counts. Being connected renews a Mac. */
export async function checkCredential(db: D1Database, role: Role, id: string): Promise<number | null> {
  const now = new Date().toISOString();
  const query = role === "anchor"
    ? db.prepare("UPDATE mac SET expiresAt = ?, lastSeenAt = ? WHERE id = ? AND expiresAt > ? RETURNING expiresAt")
      .bind(new Date(Date.now() + MAC_LIFETIME).toISOString(), now, id, now)
    : db.prepare('SELECT expiresAt FROM "session" WHERE id = ? AND expiresAt > ?').bind(id, now);
  const row = await query.first<{ expiresAt: string }>();
  return row && Date.parse(row.expiresAt);
}

/** Revokes a session or Mac, then closes its sockets. Safe to repeat if closing them fails. */
export async function revoke(env: Env, table: "session" | "mac", id: string, userId: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM "${table}" WHERE id = ? AND userId = ?`).bind(id, userId).run();
  await env.ORBIT_DO.getByName(userId).dropCredential(id);
}
