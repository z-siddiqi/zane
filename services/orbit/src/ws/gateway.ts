import { createAuth, DEV_ORIGIN } from "../auth";
import { findMac } from "../credentials";
import type { Env, Role } from "../types";

const ROLES: Record<string, Role> = { "/ws/client": "client", "/ws/anchor": "anchor" };

export async function handleWsRequest(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  const role = ROLES[url.pathname];
  if (!role) return null;

  // Browsers always send Origin, so this refuses pages on other sites. Anchor sends none.
  const origin = req.headers.get("origin");
  if (origin && origin !== url.origin && origin !== DEV_ORIGIN) {
    return new Response("Origin not allowed", { status: 403 });
  }

  // Browsers connect with their session cookie and Macs with their own token. Neither works for the other.
  // An upgrade can't renew the cookie, so it doesn't renew the session either.
  const credential = role === "anchor"
    ? await findMac(env.DB, req.headers)
    : (await createAuth(env, url.origin).api.getSession({ headers: req.headers, query: { disableRefresh: true } }))?.session;
  if (!credential) {
    console.warn(`[orbit] ws auth failed: ${url.pathname}`);
    return new Response("Unauthorised", { status: 401 });
  }

  if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Upgrade required", { status: 426 });
  }

  console.log(`[orbit] ws upgrade accepted: ${url.pathname} userId=${credential.userId}`);
  const nextReq = new Request(req, { headers: new Headers(req.headers) });
  nextReq.headers.set("x-orbit-role", role);
  nextReq.headers.set("x-orbit-user-id", credential.userId);
  nextReq.headers.set("x-orbit-credential-id", credential.id);
  return env.ORBIT_DO.getByName(credential.userId).fetch(nextReq);
}
