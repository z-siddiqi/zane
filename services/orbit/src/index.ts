import { Hono } from "hono";
import { AUTH_PATHS, createAuth } from "./auth";
import { handleWsRequest } from "./ws/gateway";
import type { Env } from "./types";

export { OrbitRelay } from "./relay/orbit-relay-do";

const httpApp = new Hono<{ Bindings: Env }>();
httpApp.on(["GET", "POST"], AUTH_PATHS, (c) => createAuth(c.env, new URL(c.req.url).origin).handler(c.req.raw));

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return (await handleWsRequest(req, env)) ?? httpApp.fetch(req, env);
  },
};
