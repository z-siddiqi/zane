import { createHash, randomBytes } from "node:crypto";
import { basename, resolve } from "node:path";

import { StreamableHTTPTransport } from "@hono/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Context } from "hono";
import { z } from "zod";

import { EVENTS } from "../../../shared/api";
import { whenLabel } from "../../../shared/schedules";
import { PORT } from "./config";
import { zaneDb } from "./db";
import type { Delegation } from "./delegation";
import type { Engine, ZaneServer } from "./engine";
import { readTools } from "./rpc/projects";
import type { Wakeups } from "./wakeups";

/** Tokens an agent's threads may still hold: a turn running across a restart keeps its old one. */
const KEEP_TOKENS = 5;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** This run's token for each agent folder. */
const current = new Map<string, string>();

/** Anchor's MCP server as an agent sees it, with a token for that agent. */
export async function zaneServer(path: string): Promise<ZaneServer> {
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

interface McpDeps {
  engine: Pick<Engine, "readTask">;
  broadcast: (message: unknown) => void;
  /** Why the phone can't get a push right now, if it can't. */
  cantPush: () => string | null;
  wakeups: Pick<Wakeups, "add" | "all" | "cancel">;
  delegation: Delegation;
}

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

/** Answers agents' MCP requests. The token says which agent; Codex says which of its tasks is calling. */
export function createMcp({ engine, broadcast, cantPush, wakeups, delegation }: McpDeps) {
  return async (c: Context) => {
    const token = c.req.header("authorization")?.replace(/^Bearer /, "");
    const agent = token
      ? zaneDb().query<{ agent: string }, [string]>("SELECT agent FROM agent_tokens WHERE hash = ?").get(hash(token))?.agent
      : undefined;
    if (!agent) return c.json({ error: "Unknown agent" }, 401);

    /** The task making a call, which must be one of this agent's. */
    async function caller(meta: Record<string, unknown> | undefined) {
      const taskId = typeof meta?.threadId === "string" ? meta.threadId : "";
      const task = taskId ? await engine.readTask(taskId).catch(() => null) : null;
      if (!task || resolve(task.cwd) !== agent) throw new Error("This tool only works inside the agent's own tasks.");
      return task;
    }

    // Only the tools the agent's grants allow exist for it, checked on every request.
    const allowed = (await readTools(agent)).zane;
    const server = new McpServer({ name: "zane", version: "1.0.0" });
    if (allowed.includes("notify_user")) server.registerTool("notify_user", {
      description: "Push a notification to the user's phone, for something they'd want to know now. Keep it terse.",
      inputSchema: {
        title: z.string().trim().min(1).max(40).describe("A few words, up to 40 characters."),
        text: z.string().trim().min(1).max(120).describe("One short sentence, up to 120 characters."),
      },
    }, async ({ title, text }, extra) => {
      const task = await caller(extra._meta);
      const why = cantPush();
      if (why) return { isError: true, content: [{ type: "text", text: `Not sent: ${why}.` }] };
      broadcast({ method: EVENTS.notify, params: { taskId: task.id, title, text } });
      return { content: [{ type: "text", text: "Sent." }] };
    });

    if (allowed.includes("wakeups")) {
      server.registerTool("schedule_wakeup", {
        description: "Continue this task later: at that time your note arrives here as a new message, and you pick up "
          + "where you left off. For checking back on something, not recurring work. The user sees pending wake-ups.",
        inputSchema: {
          minutes: z.number().int().min(1).max(43_200).optional().describe("How long from now. Give this or `at`."),
          at: z.string().optional().describe("When, as an ISO date and time, e.g. 2026-01-05T09:00 (local time)."),
          note: z.string().trim().min(1).max(300).describe("What to do then, written to your future self, up to 300 characters."),
        },
      }, async ({ minutes, at, note }, extra) => {
        const task = await caller(extra._meta);
        const time = minutes ? Date.now() + minutes * 60_000 : at ? Date.parse(at) : Number.NaN;
        if (Number.isNaN(time)) throw new Error("Give `minutes`, or `at` as an ISO date and time.");
        const wakeup = await wakeups.add(task.id, time, note);
        return text(`Scheduled ${wakeup.id} for ${whenLabel(wakeup.at)}.`);
      });

      server.registerTool("list_wakeups", {
        description: "Your pending wake-ups, including ones set in your other tasks.",
      }, async (extra) => {
        await caller(extra._meta);
        const pending = [];
        for (const wakeup of wakeups.all()) {
          const task = await engine.readTask(wakeup.taskId).catch(() => null);
          if (task && resolve(task.cwd) === agent) pending.push(wakeup);
        }
        return text(pending.length ? pending.map((w) => `${w.id}: ${whenLabel(w.at)}, ${w.note}`).join("\n") : "None.");
      });

      server.registerTool("cancel_wakeup", {
        description: "Cancel one of this task's pending wake-ups.",
        inputSchema: { id: z.string().trim().min(1) },
      }, async ({ id }, extra) => {
        const task = await caller(extra._meta);
        await wakeups.cancel(task.id, id);
        return text("Cancelled.");
      });
    }

    const delegates = await delegation.delegatesOf(agent);
    if (delegates.length) {
      server.registerTool("list_agents", {
        description: "The agents you can hand work to with delegate_task.",
      }, async () => text(delegates.map((a) => `${basename(a.path)}: ${a.name}, ${a.job}`).join("\n")));

      server.registerTool("delegate_task", {
        description: "Hand work to another agent, which does it in its own task with its own tools, and wait for its "
          + "reply. The user sees that task too. If it takes long, you're told to call wait_for_task.",
        inputSchema: {
          agent: z.string().trim().min(1).describe("Its id from list_agents."),
          prompt: z.string().trim().min(1).max(4_000).describe("What to do, with everything it needs to know."),
        },
      }, async ({ agent: to, prompt }, extra) => {
        const task = await caller(extra._meta);
        return text(await delegation.delegate({ agent, taskId: task.id }, to, prompt, extra.signal));
      });

      server.registerTool("wait_for_task", {
        description: "Keep waiting for a task you delegated, and get its reply when it's done.",
        inputSchema: { taskId: z.string().trim().min(1) },
      }, async ({ taskId }, extra) => {
        await caller(extra._meta);
        return text(await delegation.waitFor(agent, taskId, extra.signal));
      });
    }

    const transport = new StreamableHTTPTransport();
    await server.connect(transport);
    return transport.handleRequest(c);
  };
}
