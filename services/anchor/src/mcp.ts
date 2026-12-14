import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";

import { StreamableHTTPTransport } from "@hono/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Context } from "hono";
import { z } from "zod";

import { EVENTS } from "../../../shared/api";
import { PORT } from "./config";
import { zaneDb } from "./db";
import type { Engine, ZaneServer } from "./engine";

/** Tokens an agent's threads may still hold: a turn running across a restart keeps its old one. */
const KEEP_TOKENS = 5;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** This run's token for each agent folder. */
const current = new Map<string, string>();

/** Anchor's MCP server as an agent sees it, with a token for that agent. */
export async function zaneServer(agent: string): Promise<ZaneServer> {
  const path = resolve(agent);
  let token = current.get(path);
  if (!token) {
    token = randomBytes(32).toString("hex");
    // Only hashes are kept, so an agent that reads the database can't act as another.
    const db = zaneDb();
    db.run("INSERT INTO agent_tokens (hash, agent, created) VALUES (?, ?, ?)", [hash(token), path, Date.now()]);
    db.run(`DELETE FROM agent_tokens WHERE agent = ? AND hash NOT IN
      (SELECT hash FROM agent_tokens WHERE agent = ? ORDER BY created DESC LIMIT ?)`, [path, path, KEEP_TOKENS]);
    current.set(path, token);
  }
  return { url: `http://127.0.0.1:${PORT}/mcp`, token };
}

function agentOf(token: string): string | undefined {
  return zaneDb().query<{ agent: string }, [string]>("SELECT agent FROM agent_tokens WHERE hash = ?").get(hash(token))?.agent;
}

/** Answers agents' MCP requests. The token says which agent; Codex says which of its tasks is calling. */
/** `cantPush` says why the phone can't get a push right now, if it can't. */
export function createMcp(engine: Pick<Engine, "readTask">, broadcast: (message: unknown) => void, cantPush: () => string | null) {
  return async (c: Context) => {
    const token = c.req.header("authorization")?.replace(/^Bearer /, "");
    const agent = token ? agentOf(token) : undefined;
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
      const why = cantPush();
      if (why) return { isError: true, content: [{ type: "text", text: `Not sent: ${why}.` }] };
      broadcast({ method: EVENTS.notify, params: { taskId: task.id, title, text } });
      return { content: [{ type: "text", text: "Sent." }] };
    });

    const transport = new StreamableHTTPTransport();
    await server.connect(transport);
    return transport.handleRequest(c);
  };
}
