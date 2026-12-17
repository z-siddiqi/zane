import { z } from "zod";

import type { AccountView, Agent, Delegations, FolderList, Message, ModelOption, Project, Skill, TaskSummary, TaskView, Tool, Wakeup } from "../../../../shared/api";
import type { ScheduleView } from "../../../../shared/schedules";

// The Zane API: each method's params, checked before any handler runs, and what it returns. The
// web app imports these types, so a call with a wrong name or params fails to compile.

const text = z.string().trim().min(1);
const taskId = z.object({ taskId: text });
const agent = z.object({ path: text });

/** Only known values, and never full disk access, whatever a phone sends. */
const options = z.object({
  model: z.string(),
  reasoningEffort: text,
  serviceTier: text,
  personality: z.enum(["default", "friendly", "pragmatic", "none"]),
  sandbox: z.enum(["read-only", "workspace-write"]),
  mode: z.enum(["code", "plan"]),
}).partial();

const message = { text: z.string().default(""), images: z.array(z.string()).default([]) };

export const methods = {
  "zane.tasks.list": z.object({ path: z.string().optional(), cursor: z.string().nullish(), limit: z.number().int().min(1).max(100).default(50) }),
  "zane.task.open": taskId,
  "zane.task.older": taskId.extend({ cursor: text }),
  "zane.task.start": z.object({ cwd: text, ...message, options: options.default({}) }),
  "zane.task.send": taskId.extend({ ...message, options: options.optional() }),
  "zane.task.stop": taskId,
  "zane.task.delete": taskId,
  "zane.task.answer": taskId.extend({
    requestId: text,
    answer: z.union([
      z.object({ decision: z.enum(["allow", "allowAlways", "deny", "stop"]) }),
      z.object({ fields: z.record(z.string(), z.array(z.string())) }),
      z.object({ answers: z.record(z.string(), z.array(z.string())) }),
    ]),
  }),
  "zane.task.skills": taskId,
  "zane.task.files": taskId.extend({ query: z.string().default("") }),
  "zane.models": z.object({}),
  "zane.account": z.object({}),
  "zane.account.resetLimits": z.object({ creditId: z.string().optional() }),
  "zane.schedules.list": agent,
  "zane.schedules.save": agent.extend({ schedule: z.record(z.string(), z.unknown()) }),
  "zane.schedules.delete": agent.extend({ id: text }),
  "zane.schedules.run": agent.extend({ id: text }),
  "zane.wakeups.list": taskId,
  "zane.wakeups.cancel": taskId.extend({ id: text }),
  "zane.delegations.get": taskId,
  "zane.folders.list": z.object({ path: z.string().trim().optional() }),
  "zane.projects.list": z.object({}),
  "zane.agents.create": z.object({ project: text, name: text, job: text, tools: z.array(z.string()).default([]) }),
  "zane.images.save": z.object({ dataBase64: text }),
  "zane.images.read": taskId.extend({ path: text }),
  "zane.tools.list": z.object({}),
  "zane.tools.search": z.object({ query: text }),
  "zane.tools.install": z.object({ name: text }),
} satisfies Record<string, z.ZodType>;

export interface Results {
  "zane.tasks.list": { tasks: TaskSummary[]; nextCursor: string | null };
  "zane.task.open": TaskView;
  "zane.task.older": { messages: Message[]; olderCursor: string | null };
  "zane.task.start": { taskId: string };
  "zane.task.send": void;
  "zane.task.stop": void;
  "zane.task.delete": void;
  "zane.task.answer": void;
  "zane.task.skills": { skills: Skill[] };
  "zane.task.files": { files: string[] };
  "zane.models": { models: ModelOption[] };
  "zane.account": AccountView;
  "zane.account.resetLimits": { outcome: string };
  "zane.schedules.list": { schedules: ScheduleView[] };
  "zane.schedules.save": { schedule: ScheduleView };
  "zane.schedules.delete": void;
  "zane.schedules.run": void;
  "zane.wakeups.list": { wakeups: Wakeup[] };
  "zane.wakeups.cancel": void;
  "zane.delegations.get": Delegations;
  "zane.folders.list": FolderList;
  "zane.projects.list": { projects: Project[] };
  "zane.agents.create": { agent: Agent };
  "zane.images.save": { path: string };
  "zane.images.read": { mimeType: string; dataBase64: string };
  "zane.tools.list": { tools: Tool[] };
  "zane.tools.search": { tools: Tool[] };
  "zane.tools.install": { signInUrl: string | null };
}

export type Method = keyof typeof methods;
/** What a caller sends. */
export type Params<M extends Method> = z.input<(typeof methods)[M]>;
/** What a handler gets, once checked. */
export type Checked<M extends Method> = z.output<(typeof methods)[M]>;
export type Handler<M extends Method> = (params: Checked<M>) => Promise<Results[M]>;
export type Handlers = { [M in Method]?: Handler<M> };
