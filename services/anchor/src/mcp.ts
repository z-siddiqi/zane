import { randomBytes } from "node:crypto";
import { resolve } from "node:path";

import { StreamableHTTPTransport } from "@hono/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Context } from "hono";
import { z } from "zod";

import { EVENTS } from "../../../shared/api";
import { PORT } from "./config";
import type { Engine, ZaneServer } from "./engine";

/**
 * Agents' tokens for Anchor's MCP server, by token. Only in memory: Codex keeps each in its
 * thread's config, which it never writes to disk, so no agent can read another's.
 */
const agents = new Map<string, string>();

/** Anchor's MCP server as an agent sees it: one token per agent folder. */
export function zaneServer(agent: string): ZaneServer {
  const path = resolve(agent);
  let token = [...agents].find(([, folder]) => folder === path)?.[0];
  if (!token) {
    token = randomBytes(32).toString("hex");
    agents.set(token, path);
  }
  return { url: `http://127.0.0.1:${PORT}/mcp`, token };
}

/** Answers agents' MCP requests. The token says which agent; Codex says which of its tasks is calling. */
export function createMcp(engine: Pick<Engine, "readTask">, broadcast: (message: unknown) => void) {
  return async (c: Context) => {
    const agent = agents.get(c.req.header("authorization")?.replace(/^Bearer /, "") ?? "");
    if (!agent) return c.json({ error: "Unknown agent" }, 401);

    /** The task making a call, which must be one of this agent's. */
    async function caller(meta: Record<string, unknown> | undefined) {
      const taskId = typeof meta?.threadId === "string" ? meta.threadId : "";
      const task = taskId ? await engine.readTask(taskId).catch(() => null) : null;
      if (!task || resolve(task.cwd) !== agent) throw new Error("This tool only works inside the agent's own tasks.");
      return task;
    }

    const server = new McpServer({ name: "zane", version: "1.0.0" });
    server.registerTool("notify_user", {
      description: "Push a notification to the user's phone, for something they'd want to know now. Keep it terse.",
      inputSchema: {
        title: z.string().trim().min(1).max(40).describe("A few words."),
        text: z.string().trim().min(1).max(120).describe("One short sentence."),
      },
    }, async ({ title, text }, extra) => {
      const task = await caller(extra._meta);
      broadcast({ method: EVENTS.notify, params: { taskId: task.id, title, text } });
      return { content: [{ type: "text", text: "Sent." }] };
    });

    const transport = new StreamableHTTPTransport();
    await server.connect(transport);
    return transport.handleRequest(c);
  };
}
