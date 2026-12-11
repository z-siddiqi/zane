import type { Message, MessageKind } from "./types";

/** Transcript items shown as steps rather than as conversation. */
const STEP_KINDS = new Set<MessageKind>(["command", "file", "mcp", "web", "review", "collab", "wait", "terminal"]);

export type StepState = "running" | "done" | "failed" | "waiting";

export interface Step {
  id: string;
  /** Plain-language label, from rules (the brain refines these in M2). */
  title: string;
  /** The raw truth: the command, path or query. */
  detail: string;
  state: StepState;
  /** The full output or diff, for expanding a step. */
  body: string;
  added?: number;
  removed?: number;
}

export type ChatBlock = { kind: "message"; message: Message } | { kind: "steps"; id: string; steps: Step[] };

export interface DiffStats {
  files: number;
  added: number;
  removed: number;
}

/** Counts files and lines in a unified diff (or Codex's `path\ndiff` file-change text). */
export function diffStats(diff: string, files?: number): DiffStats {
  let added = 0;
  let removed = 0;
  let headers = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++")) headers++;
    else if (line.startsWith("+")) added++;
    else if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return { files: files ?? headers, added, removed };
}

/** `bash -lc 'cd x && rg y'` → `rg y`: the part a person would have typed. */
export function unwrapShell(command: string): string {
  const wrapped = command.match(/^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/);
  const inner = wrapped ? wrapped[2] : command;
  return inner.replace(/^cd\s+\S+\s*&&\s*/, "").trim();
}

const basename = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

function commandTitle(command: string): string {
  const [program = "", sub = ""] = command.split(/\s+/);
  if (/\b(test|pytest|jest|vitest)\b/.test(command)) return "Ran the tests";
  if (["rg", "grep", "ag", "ack"].includes(program)) return "Searched the code";
  if (["find", "fd"].includes(program)) return "Looked for files";
  if (["cat", "sed", "head", "tail", "nl", "less", "bat"].includes(program)) {
    return `Read ${basename(command.split(/\s+/).at(-1) ?? "a file")}`;
  }
  if (["ls", "tree"].includes(program)) return "Listed files";
  if (program === "git") {
    if (["status", "diff", "log", "show", "branch"].includes(sub)) return "Checked git";
    return sub === "commit" ? "Committed" : `Ran git ${sub}`;
  }
  if (/\b(install|add)\b/.test(sub) && ["npm", "bun", "pnpm", "yarn", "pip", "cargo", "go"].includes(program)) {
    return "Installed packages";
  }
  if (/\b(build|tsc)\b/.test(command)) return "Built the project";
  return program ? `Ran ${program}` : "Ran a command";
}

function stepState(message: Message): StepState {
  if (message.awaitingApproval) return "waiting";
  const { status, exitCode } = message.metadata ?? {};
  if (message.streaming || status === "inProgress") return "running";
  if (status === "failed" || status === "declined" || (exitCode !== undefined && exitCode !== 0)) return "failed";
  return "done";
}

/** A transcript item as a step: what it did in words, plus the raw detail. */
export function stepOf(message: Message): Step {
  const [first = "", ...rest] = message.text.split("\n");
  const body = rest.join("\n");
  const step = (title: string, detail: string, extra: Partial<Step> = {}): Step => ({
    id: message.id, title, detail, state: stepState(message), body, ...extra,
  });

  switch (message.kind) {
    case "command": {
      const command = unwrapShell(first.replace(/^\$ /, ""));
      return step(commandTitle(command), command);
    }
    case "file": {
      const paths = message.text.split("\n\n").map((block) => block.split("\n")[0]).filter(Boolean);
      const { added, removed } = diffStats(message.text);
      const title = paths.length === 1 ? `Edited ${basename(paths[0])}` : `Edited ${paths.length} files`;
      return step(title, paths.join(", "), { added, removed, body: message.text });
    }
    case "mcp": {
      const tool = first.replace(/^Tool:\s*/, "");
      return step(`Used ${tool}`, tool);
    }
    case "web":
      return step("Searched the web", first.replace(/^Search:\s*/, ""));
    case "collab":
      return step("Asked another agent", first);
    case "wait":
      return step("Waiting for output", first.replace(/^\(|\)$/g, ""));
    case "terminal":
      return step("Typed into the terminal", message.text.trim().split("\n").at(-1) ?? "", { body: message.text });
    default:
      return step(first || "Step", "");
  }
}

/**
 * The conversation as Chat shows it: runs of steps fold into one list, reasoning is hidden
 * (it only feeds the subtitle), and everything else stays a message.
 */
export function chatBlocks(messages: Message[]): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  for (const message of messages) {
    if (message.kind === "reasoning") continue;
    if (message.kind && STEP_KINDS.has(message.kind)) {
      const last = blocks.at(-1);
      if (last?.kind === "steps") last.steps.push(stepOf(message));
      else blocks.push({ kind: "steps", id: `steps-${message.id}`, steps: [stepOf(message)] });
      // A tool's screenshots show in the conversation, not folded into the step.
      if (message.images) blocks.push({ kind: "message", message: { ...message, id: `${message.id}-images`, role: "assistant", kind: "image", text: "" } });
      continue;
    }
    blocks.push({ kind: "message", message });
  }
  return blocks;
}

/** The newest reasoning line, as a subtitle for what the agent is doing now. */
export function latestThought(messages: Message[]): string | null {
  const reasoning = messages.findLast((message) => message.kind === "reasoning");
  const line = reasoning?.text.split("\n").find((l) => l.trim())?.replace(/\*\*/g, "").trim();
  return line || null;
}

export interface Trace {
  /** The step in progress, if any. */
  running: Step | null;
  /** Finished steps of this turn, newest first. */
  earlier: Step[];
  /** What the turn changed: Codex's live diff, else its file edits (history keeps only those). */
  changes: { diff: string; stats: DiffStats } | null;
}

/** The current turn (everything since the last user message) as Trace shows it. */
export function traceOf(messages: Message[]): Trace {
  const start = messages.findLastIndex((message) => message.role === "user") + 1;
  const turn = messages.slice(start);
  const steps = turn.filter((message) => message.kind && STEP_KINDS.has(message.kind)).map(stepOf);
  const running = steps.findLast((step) => step.state === "running" || step.state === "waiting") ?? null;
  const live = turn.findLast((message) => message.kind === "diff")?.text;
  const edits = turn.filter((message) => message.kind === "file").map((message) => message.text);
  const editedFiles = new Set(edits.flatMap((text) => text.split("\n\n").map((block) => block.split("\n")[0])));
  return {
    running,
    earlier: steps.filter((step) => step !== running).reverse(),
    changes: live
      ? { diff: live, stats: diffStats(live) }
      : edits.length ? { diff: edits.join("\n\n"), stats: diffStats(edits.join("\n"), editedFiles.size) } : null,
  };
}
