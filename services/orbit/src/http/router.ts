import { Hono } from "hono";
import { createAuth } from "../auth";
import type { Env } from "../types";

export function createHttpApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/health", () => new Response(null, { status: 200 }));

  app.all("/auth/*", (c) => createAuth(c.env, new URL(c.req.url).origin).handler(c.req.raw));

  return app;
}
