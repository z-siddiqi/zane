import { DEV_ORIGIN } from "../auth";
import type { Env } from "../types";
import { getRoleFromPath, getUserId } from "./authz";

export async function handleWsRequest(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  const role = getRoleFromPath(url.pathname);
  if (!role) return null;

  // Browsers always send Origin, so this refuses pages on other sites. Anchor sends none.
  const origin = req.headers.get("origin");
  if (origin && origin !== url.origin && origin !== DEV_ORIGIN) {
    return new Response("Origin not allowed", { status: 403 });
  }

  const userId = await getUserId(req, env);
  if (!userId) {
    console.warn(`[orbit] ws auth failed: ${url.pathname}`);
    return new Response("Unauthorised", { status: 401 });
  }

  if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Upgrade required", { status: 426 });
  }

  console.log(`[orbit] ws upgrade accepted: ${url.pathname} userId=${userId}`);
  const id = env.ORBIT_DO.idFromName(userId);
  const stub = env.ORBIT_DO.get(id);
  const nextReq = new Request(req, { headers: new Headers(req.headers) });
  nextReq.headers.set("x-orbit-role", role);
  nextReq.headers.set("x-orbit-user-id", userId);
  return stub.fetch(nextReq);
}
