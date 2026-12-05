import { createAuth } from "../auth";
import type { Env, Role } from "../types";

export function getRoleFromPath(pathname: string): Role | null {
  if (pathname === "/ws/client") return "client";
  if (pathname === "/ws/anchor") return "anchor";
  return null;
}

/** The signed-in user's id: the web app sends its session cookie, Anchor a bearer token. */
export async function getUserId(req: Request, env: Env): Promise<string | null> {
  const session = await createAuth(env, new URL(req.url).origin).api.getSession({ headers: req.headers });
  return session?.user.id ?? null;
}
