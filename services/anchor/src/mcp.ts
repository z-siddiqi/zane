import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { StreamableHTTPTransport } from "@hono/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Context } from "hono";
import { z } from "zod";

import { EVENTS } from "../../../shared/api";
import { isRecord } from "../../../shared/json";
import { PORT } from "./config";
import type { Engine, ZaneServer } from "./engine";

const TOKENS_FILE = join(homedir(), ".local", "share", "zane", "agent-tokens.json");
/** Tokens an agent's threads may still hold: a turn running across a restart keeps its old one. */
const KEEP_TOKENS = 5;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Hashes of each agent's recent tokens, by agent folder. Only hashes reach the disk, so an agent
 * that reads the file can't act as another; the tokens live in threads' config, which Codex keeps
 * in memory.
 */
const saved: Record<string, string[]> = (() => {
  try {
    const file: unknown = JSON.parse(readFileSync(TOKENS_FILE, "utf8"));
    if (!isRecord(file)) return {};
    return Object.fromEntries(Object.entries(file).map(([agent, hashes]) => [
      agent, Array.isArray(hashes) ? hashes.filter((h): h is string => typeof h === "string") : [],
    ]));
  } catch {
    return {};
  }
})();

/** This run's token for each agent folder. */
const current = new Map<string, string>();

/** Anchor's MCP server as an agent sees it, with a token for that agent. */
export async function zaneServer(agent: string): Promise<ZaneServer> {
  const path = resolve(agent);
  let token = current.get(path);
  if (!token) {
    token = randomBytes(32).toString("hex");
    current.set(path, token);
    saved[path] = [hash(token), ...(saved[path] ?? [])].slice(0, KEEP_TOKENS);
    const temp = `${TOKENS_FILE}.${crypto.randomUUID()}.tmp`;
    await mkdir(dirname(TOKENS_FILE), { recursive: true });
    await writeFile(temp, `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, TOKENS_FILE);
  }
  return { url: `http://127.0.0.1:${PORT}/mcp`, token };
}

function agentOf(token: string): string | undefined {
  const given = hash(token);
  return Object.keys(saved).find((agent) => saved[agent].includes(given));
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
