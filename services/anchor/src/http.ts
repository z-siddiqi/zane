import { createHash, timingSafeEqual } from "node:crypto";
import { hostname } from "node:os";

import type { Server } from "bun";
import { Hono, type Handler } from "hono";
import { upgradeWebSocket, websocket } from "hono/bun";

import { parseJsonMessage } from "../../../shared/json";
import { codexConnected, connectCodex } from "./app-server";
import { HOST, PORT, ORBIT_URL, TOKEN } from "./config";
import { orbitConnected, sendToOrbit } from "./orbit";
import type { AnswerClient } from "./rpc/router";

const startedAt = Date.now();

const digest = (text: string) => createHash("sha256").update(text).digest();
const tokenMatches = (given: string | null) => !!TOKEN && given !== null && timingSafeEqual(digest(given), digest(TOKEN));

/** Phones on the Mac or the LAN (with the token), agents' MCP calls, and a health check. */
export function serveLocal(answerClient: AnswerClient, mcp: Handler) {
  const app = new Hono();

  app.get("/health", (c) => c.json({
    status: "ok",
    codex: codexConnected(),
    orbit: !ORBIT_URL ? "disabled" : orbitConnected() ? "connected" : "disconnected",
    uptime: Math.floor((Date.now() - startedAt) / 1000),
    port: PORT,
  }));

  app.get(
    "/ws",
    (c, next) => (tokenMatches(c.req.query("token") ?? null) ? next() : c.text("Unauthorized", 401)),
    upgradeWebSocket(() => ({
      onOpen(_, ws) {
        ws.raw?.subscribe("phones");
        connectCodex();
        ws.send(JSON.stringify({
          type: "anchor.hello",
          ts: new Date().toISOString(),
          hostname: hostname(),
          platform: process.platform,
        }));
      },
      onMessage({ data }, ws) {
        const text = typeof data === "string" ? data : new TextDecoder().decode(data as ArrayBuffer);
        const parsed = parseJsonMessage(text);
        if (!parsed) return;
        if (parsed.type === "ping") {
          ws.send(JSON.stringify({ type: "pong" }));
          return;
        }
        if (typeof parsed.type === "string" && parsed.type.startsWith("orbit.")) {
          sendToOrbit(text);
          return;
        }
        void answerClient(parsed).then((reply) => {
          if (reply && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
        });
      },
    })),
  );

  // A delegated task can take minutes; Bun would close the quiet request after 10 seconds.
  app.all("/mcp", (c, next) => {
    (c.env as Server<undefined> | undefined)?.timeout(c.req.raw, 0);
    return mcp(c, next);
  });

  return Bun.serve({ hostname: HOST, port: PORT, fetch: app.fetch, websocket });
}
