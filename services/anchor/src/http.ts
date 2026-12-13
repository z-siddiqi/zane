import { hostname } from "node:os";

import { parseJsonMessage } from "../../../shared/json";
import { codexStatus, connectCodex } from "./app-server";
import { PORT, ORBIT_URL } from "./config";
import { orbitConnected, sendToOrbit } from "./orbit";
import type { AnswerClient } from "./rpc/router";

const startedAt = Date.now();

export function serveLocal(answerClient: AnswerClient) {
  return Bun.serve({
    port: PORT,
    fetch(req, server) {
      const url = new URL(req.url);

      if (req.method === "GET" && url.pathname === "/health") {
        const orbitStatus = !ORBIT_URL ? "disabled" : orbitConnected() ? "connected" : "disconnected";
        return Response.json({
          status: "ok",
          codex: codexStatus().connected,
          orbit: orbitStatus,
          uptime: Math.floor((Date.now() - startedAt) / 1000),
          port: PORT,
        });
      }

      if (url.pathname === "/ws/anchor" || url.pathname === "/ws") {
        if (server.upgrade(req)) return new Response(null, { status: 101 });
        return new Response("Upgrade required", { status: 426 });
      }

      return new Response("Not found", { status: 404 });
    },
    websocket: {
      open(ws) {
        ws.subscribe("phones");
        connectCodex();
        ws.send(JSON.stringify({
          type: "anchor.hello",
          ts: new Date().toISOString(),
          hostname: hostname(),
          platform: process.platform,
        }));
      },
      message(ws, message) {
        const text = typeof message === "string" ? message : new TextDecoder().decode(message);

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
    },
  });
}
