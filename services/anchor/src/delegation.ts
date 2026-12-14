import type { Database } from "bun:sqlite";
import { basename } from "node:path";

import { EVENTS, type Agent, type Delegations } from "../../../shared/api";
import { zaneDb } from "./db";
import type { Engine, TurnStatus } from "./engine";
import { listProjects, readGrants, runOptions } from "./rpc/projects";
import type { Handlers } from "./rpc/router";
import type { Tasks } from "./tasks";

/** How long one wait lasts before the agent is told to wait again. */
export const WAIT_MS = 10 * 60_000;

interface DelegationOptions {
  db?: Database;
  waitMs?: number;
}

/** The agents `agent`'s grants let it hand work to: others in its project, by folder name. */
async function delegatesOf(agent: string): Promise<Agent[]> {
  const { delegates } = await readGrants(agent).catch(() => ({ delegates: [] }));
  const names = Array.isArray(delegates) ? delegates.filter((name): name is string => typeof name === "string") : [];
  const project = (await listProjects()).projects.find((p) => p.agents.some((a) => a.path === agent));
  return project?.agents.filter((a) => a.path !== agent && names.includes(basename(a.path))) ?? [];
}

/** An agent's task hands work to another agent and waits for its turn to end. */
export function createDelegation(
  tasks: Pick<Tasks, "start" | "lastReply">,
  engine: Pick<Engine, "onEvent" | "readTask">,
  broadcast: (message: unknown) => void,
  { db = zaneDb(), waitMs = WAIT_MS }: DelegationOptions = {},
) {
  const waiting = new Map<string, Set<(status: TurnStatus) => void>>();

  engine.onEvent((event) => {
    if (event.type !== "turn" || event.status === "running") return;
    for (const done of waiting.get(event.taskId) ?? []) done(event.status);
  });

  /** Waits for the task's turn to end; `started` skips checking whether it already has. */
  async function wait(taskId: string, name: string, signal: AbortSignal, started = false): Promise<string> {
    let done: (status: TurnStatus | "timeout") => void = () => {};
    const ended = new Promise<TurnStatus | "timeout">((resolve) => { done = resolve; });
    const listeners = waiting.get(taskId) ?? new Set();
    waiting.set(taskId, listeners.add(done));
    const timer = setTimeout(() => done("timeout"), waitMs);
    signal.addEventListener("abort", () => done("timeout"));
    try {
      if (!started && (await engine.readTask(taskId)).state === "idle") done("completed");
      const outcome = await ended;
      if (outcome === "timeout") {
        const { state } = await engine.readTask(taskId);
        return `${name} is still ${state === "waiting" ? "waiting on the user" : "working"}. Call wait_for_task with ${taskId} to keep waiting.`;
      }
      const reply = await tasks.lastReply(taskId);
      if (outcome === "completed") return `${name} replied:\n\n${reply}`;
      return `${name}'s task ${outcome === "interrupted" ? "was stopped" : "failed"}.${reply ? `\n\n${reply}` : ""}`;
    } finally {
      clearTimeout(timer);
      listeners.delete(done);
      if (!listeners.size) waiting.delete(taskId);
    }
  }

  async function delegate(from: { agent: string; taskId: string }, to: string, prompt: string, signal: AbortSignal): Promise<string> {
    if (db.query("SELECT 1 FROM delegations WHERE task_id = ?").get(from.taskId)) {
      throw new Error("A delegated task can't delegate further; reply with what you found instead.");
    }
    const target = (await delegatesOf(from.agent)).find((a) => basename(a.path) === to);
    if (!target) throw new Error(`You can't delegate to ${to}; list_agents shows who you can.`);
    const { taskId } = await tasks.start({ cwd: target.path, text: prompt, images: [], options: await runOptions(target.path) });
    db.run("INSERT INTO delegations (task_id, parent_task_id, from_agent, agent_name) VALUES (?, ?, ?, ?)",
      [taskId, from.taskId, from.agent, target.name]);
    broadcast({ method: EVENTS.delegationsChanged, params: { taskId: from.taskId } });
    return wait(taskId, target.name, signal, true);
  }

  async function waitFor(agent: string, taskId: string, signal: AbortSignal): Promise<string> {
    const row = db.query<{ name: string }, [string, string]>("SELECT agent_name AS name FROM delegations WHERE task_id = ? AND from_agent = ?").get(taskId, agent);
    if (!row) throw new Error("You didn't delegate that task.");
    return wait(taskId, row.name, signal);
  }

  async function linked(taskId: string): Promise<Delegations> {
    const parent = db.query<{ taskId: string; agent: string }, [string]>(
      "SELECT parent_task_id AS taskId, from_agent AS agent FROM delegations WHERE task_id = ?").get(taskId);
    const agents = parent ? (await listProjects()).projects.flatMap((p) => p.agents) : [];
    const from = parent && { taskId: parent.taskId, agent: agents.find((a) => a.path === parent.agent)?.name ?? basename(parent.agent) };
    const children = db.query<{ taskId: string; agent: string }, [string]>(
      "SELECT task_id AS taskId, agent_name AS agent FROM delegations WHERE parent_task_id = ?").all(taskId);
    const active = await Promise.all(children.map(async (child) => {
      const state = await engine.readTask(child.taskId).then((task) => task.state, () => "idle" as const);
      return { ...child, state };
    }));
    return { from, active: active.filter((child) => child.state !== "idle") };
  }

  const handlers = {
    "zane.delegations.get": ({ taskId }) => linked(taskId),
  } satisfies Handlers;

  return { handlers, delegatesOf, delegate, waitFor };
}

export type Delegation = ReturnType<typeof createDelegation>;
