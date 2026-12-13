import { chmod } from "node:fs/promises";

import { CREDENTIALS_FILE } from "../config";

export async function loadSessionToken(): Promise<string | null> {
  if (!CREDENTIALS_FILE) return null;
  const saved = await Bun.file(CREDENTIALS_FILE).json().catch(() => null);
  return typeof saved?.sessionToken === "string" ? saved.sessionToken : null;
}

export async function saveSessionToken(sessionToken: string): Promise<boolean> {
  if (!CREDENTIALS_FILE) return false;
  try {
    await Bun.write(CREDENTIALS_FILE, JSON.stringify({ sessionToken }, null, 2) + "\n");
    await chmod(CREDENTIALS_FILE, 0o600);
    return true;
  } catch (err) {
    console.warn("[anchor] could not save credentials", err);
    return false;
  }
}
