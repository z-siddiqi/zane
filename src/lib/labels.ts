import type { Message, MessageKind, Subagent } from "../../shared/api";

/** Transcript items shown as steps rather than as conversation. */
const STEP_KINDS = new Set<MessageKind>(["command", "file", "mcp", "web", "review", "collab", "agentActivity", "result", "hook", "sleep", "wait", "terminal"]);

type StepState = "running" | "done" | "failed" | "waiting";
export type StepIcon = "look" | "edit" | "run" | "tool" | "hook" | "wait" | "agent";

/** One line in Chat: a step, or a run of reads or edits folded into one. */
export interface Step {
  id: string;
  icon: StepIcon;
  /** Plain-language label for the step. */
  title: string;
  /** Muted words after the title: a tool's answer, a hook's instruction or a wait. */
  rest: string;
  state: StepState;
  /** What a tap shows: the command, paths, output or diff. */
  detail: string;
  /** Shown without a tap: the last lines of a running or failed step's output. */
  output: string;
  /** Reads and searches in a row fold together, as do edits; a finished wait joins the line before it. */
  group?: "look" | "edit" | "trail";
  files?: number;
  added?: number;
  removed?: number;
}

export type ChatAgent = Subagent & Required<Pick<Subagent, "name" | "state">>;

export type ChatBlock =
  | { kind: "message"; message: Message }
  | { kind: "steps"; id: string; steps: Step[] }
  | { kind: "agent"; id: string; agent: ChatAgent }
  | { kind: "worked"; id: string; durationMs?: number; files: number; added: number; removed: number; blocks: ChatBlock[] };

interface DiffStats {
  files: number;
  added: number;
  removed: number;
}

/** Counts files and lines in a unified diff (or Codex's `path\ndiff` file-change text). */
export function diffStats(diff: string): DiffStats {
  let added = 0;
  let removed = 0;
  let headers = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++")) headers++;
    else if (line.startsWith("+")) added++;
    else if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return { files: headers, added, removed };
}

const basename = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

function commandTitle(command: string): string {
  const [program = "", sub = ""] = command.split(/\s+/);
  if (/\b(bun|npm|pnpm|yarn|go|cargo|deno)\s+(run\s+)?test\b|(^|\s)(pytest|jest|vitest)\b/.test(command)) return "Ran the tests";
  if (["rg", "grep", "ag", "ack"].includes(program)) return "Searched the code";
  if (["find", "fd"].includes(program)) return "Looked for files";
  if (["cat", "sed", "head", "tail", "nl", "less", "bat"].includes(program)) {
    const file = command.split(/&&|\|\||[;|]/)[0].trim().split(/\s+/).at(-1);
    return `Read ${basename(file?.replace(/^['"]|['"]$/g, "") ?? "a file")}`;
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

function stepState(message: Message, waiting: boolean): StepState {
  if (waiting) return "waiting";
  if (message.streaming || message.status === "running") return "running";
  if (message.status === "failed" || message.status === "declined" || (message.exitCode ?? 0) !== 0) return "failed";
  return "done";
}

/** A transcript item as a step: what it did in words, plus the raw detail. */
function stepOf(message: Message, waiting: boolean): Step {
  const [first = "", ...rest] = message.text.split("\n");
  const body = rest.join("\n");
  const state = stepState(message, waiting);
  const step = (title: string, detail: string, icon: StepIcon, extra: Partial<Step> & { body?: string } = {}): Step => {
    const { body: shown = body, ...more } = extra;
    const output = lines(shown);
    return {
      id: message.id, icon, title, rest: "", state,
      detail: [detail, shown.trim()].filter(Boolean).join("\n\n"),
      output: state === "running" ? output.slice(-2).join("\n") : state === "failed" ? (output.length ? output : [detail]).slice(-2).join("\n") : "",
      ...more,
    };
  };

  switch (message.kind) {
    case "command": {
      const command = first.replace(/^\$ /, "");
      const title = commandTitle(command);
      const looking = /^(Read |Searched the code|Looked for files|Listed files)/.test(title);
      return step(title, command, looking ? "look" : "run", looking ? { group: "look" } : {});
    }
    case "file": {
      const paths = message.text.split(/\n{2,}/).map((block) => block.split("\n")[0]).filter(Boolean);
      const title = paths.length === 1 ? `Edited ${basename(paths[0])}` : `Changed ${paths.length} files`;
      return step(title, "", "edit", { group: "edit", ...diffStats(message.text), files: paths.length, body: message.text });
    }
    case "mcp": {
      const tool = first.replace(/^Tool:\s*/, "");
      return step(`Used ${tool}`, tool, "tool");
    }
    case "web":
      return step("Searched the web", first.replace(/^Search:\s*/, ""), "look");
    case "collab":
      return step("Asking another agent failed", message.text, "agent", { body: "" });
    case "agentActivity":
      return step(first, body, "agent", { body: "" });
    case "result":
      return step(first ? `Result from ${first}` : "Tool result", first, "tool", { rest: lines(body)[0] ?? "" });
    case "hook":
      return step("Hook instructions", message.text, "hook", { body: "", rest: first });
    case "sleep":
      return step(`${message.streaming ? "Waiting" : "Waited"} ${first}`, "", "wait", { group: "trail" });
    case "wait":
      return step("Waiting for output", first.replace(/^\(|\)$/g, ""), "wait");
    case "terminal":
      return step("Typed into the terminal", "", "run", { body: message.text });
    default:
      return step(first || "Step", "", "run");
  }
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim());
}

function sentence(text: string): string {
  return text[0].toLowerCase() + text.slice(1);
}

function totals(items: Pick<Step, "files" | "added" | "removed">[]) {
  const sum = (key: "files" | "added" | "removed") => items.reduce((total, item) => total + (item[key] ?? 0), 0);
  return { files: sum("files"), added: sum("added"), removed: sum("removed") };
}

/** "Read a.go and b.go, searched the code". */
function lookedAt(steps: Step[]): string {
  const reads = steps.filter((step) => step.title.startsWith("Read ")).map((step) => step.title.slice(5));
  const others = steps.filter((step) => !step.title.startsWith("Read ")).map((step) => sentence(step.title));
  const read = reads.length > 2 ? `read ${reads.length} files` : reads.length ? `read ${reads.join(" and ")}` : "";
  const text = [...new Set([read, ...others])].filter(Boolean).join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

/** A run of steps as one line. The worst state wins, so one failure marks the line. */
function joined(run: Step[]): Step {
  const trail = run.slice(1).filter((step) => step.group === "trail");
  const steps = run.filter((step) => !trail.includes(step));
  const [first] = steps;
  const line =
    steps.length === 1 ? first
    : first.group === "edit" ? { ...first, title: `Changed ${totals(steps).files} files`, ...totals(steps) }
    : { ...first, title: "Looked around", rest: lookedAt(steps) };
  return {
    ...line,
    rest: [line.rest, ...trail.map((step) => step.title)].filter(Boolean).join(". "),
    state: (["failed", "waiting", "running"] as const).find((state) => run.some((step) => step.state === state)) ?? "done",
    detail: run.map((step) => step.detail).filter(Boolean).join("\n\n"),
    output: run.find((step) => step.output)?.output ?? "",
  };
}

/** Steps in a row as Chat lines: reads or edits join up, and a finished wait trails the line before it. */
function linesOf(steps: Step[]): Step[] {
  const runs: Step[][] = [];
  for (const step of steps) {
    const run = runs.at(-1);
    const joins = step.group === "trail" ? step.state === "done" : !!step.group && step.group === run?.[0].group;
    if (run && joins) run.push(step);
    else runs.push([step]);
  }
  return runs.map(joined);
}

/** Anchor's note for how a turn ended: finished, stopped or failed. */
function endsTurn(message: Message): boolean {
  return message.kind === "worked" || /^(interrupted|error)-/.test(message.id);
}

/** Messages by turn. A turn starts at the first user message after the last one ended, so steering mid-turn doesn't split it. */
function turnsOf(messages: Message[]): Message[][] {
  const turns: Message[][] = [[]];
  let ended = true;
  for (const message of messages) {
    if (message.role === "user" && ended) turns.push([]);
    if (message.role === "user") ended = false;
    turns.at(-1)!.push(message);
    if (endsTurn(message)) ended = true;
  }
  return turns.filter((turn) => turn.length);
}

/** A turn's blocks: steps in a row become lines, and each subagent it mentions shows once. */
function blocksOf(turn: Message[], waitingOn: Set<string>, agents: Map<string, ChatAgent>): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  const shown = new Set<string>();
  let steps: Step[] = [];
  const flush = () => {
    if (steps.length) blocks.push({ kind: "steps", id: `steps-${steps[0].id}`, steps: linesOf(steps) });
    steps = [];
  };

  for (const message of turn) {
    if (message.kind === "reasoning" || message.kind === "worked") continue;
    // Subagents show as bubbles, so Codex's calls to them only show when they fail.
    if (message.kind === "collab" && !message.agents?.length && message.status !== "failed") continue;
    if (message.agents?.length) {
      for (const { id, ...news } of message.agents) {
        // One record per subagent, so its bubble in an earlier turn shows the latest too.
        const agent = agents.get(id) ?? { id, name: "subagent", state: "running" };
        agents.set(id, Object.assign(agent, Object.fromEntries(Object.entries(news).filter(([, value]) => value !== undefined))));
        if (shown.has(id)) continue;
        shown.add(id);
        flush();
        blocks.push({ kind: "agent", id: `${message.id}-${id}`, agent });
      }
      continue;
    }
    if (message.kind && STEP_KINDS.has(message.kind)) {
      steps.push(stepOf(message, waitingOn.has(message.id)));
      // A tool's screenshots show in the conversation, not folded into the step.
      if (message.images) {
        flush();
        blocks.push({ kind: "message", message: { ...message, id: `${message.id}-images`, role: "assistant", kind: "image", text: "" } });
      }
      continue;
    }
    flush();
    blocks.push({ kind: "message", message });
  }
  flush();
  return blocks;
}

const isReply = (block: ChatBlock) => block.kind === "message" && block.message.role === "assistant" && !block.message.kind;

/**
 * A finished turn's work, from its first step to its reply, folds into one line.
 * What the user said and notices, plans, diffs and screenshots stay in view.
 */
function folded(blocks: ChatBlock[], worked: Message | undefined): ChatBlock[] {
  const first = blocks.findIndex((block) => block.kind !== "message");
  if (!worked || first === -1) return blocks;
  const reply = blocks.findLastIndex(isReply);
  const end = reply > first ? reply : blocks.length;
  const work = blocks.slice(first, end);
  const foldable = (block: ChatBlock) => block.kind !== "message" || isReply(block);
  const edits = work.flatMap((block) => (block.kind === "steps" ? block.steps.filter((step) => step.icon === "edit") : []));
  return [
    ...blocks.slice(0, first),
    { kind: "worked", id: worked.id, durationMs: worked.durationMs, ...totals(edits), blocks: work.filter(foldable) },
    ...work.filter((block) => !foldable(block)),
    ...blocks.slice(end),
  ];
}

/** "45s", "1m 48s", "2h 5m". */
export function durationLabel(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * The conversation as Chat shows it, turn by turn: steps become lines, subagents become
 * bubbles, reasoning is hidden (it only feeds the subtitle), and a finished turn's work folds away.
 */
export function chatBlocks(messages: Message[], waitingOn: Set<string> = new Set()): ChatBlock[] {
  const agents = new Map<string, ChatAgent>();
  return turnsOf(messages).flatMap((turn) => folded(blocksOf(turn, waitingOn, agents), turn.find((m) => m.kind === "worked")));
}

/** The main passkey providers by AAGUID, from github.com/passkeydeveloper/passkey-authenticator-aaguids. */
export const PASSKEY_PROVIDERS: Record<string, string> = {
  "fbfc3007-154e-4ecc-8c0b-6e020557d7bd": "Apple Passwords",
  "dd4ec289-e01d-41c9-bb89-70fa845d4bf2": "Apple Passwords",
  "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4": "Google Password Manager",
  "bada5566-a7aa-401f-bd96-45619a55120d": "1Password",
  "d548826e-79b4-db40-a3d8-11116f7e8349": "Bitwarden",
  "08987058-cadc-4b81-b6e1-30de50dcbe96": "Windows Hello",
  "9ddd1817-af5a-4672-a2b9-3e3dd95000a9": "Windows Hello",
  "6028b017-b1d4-4c02-b4b3-afcdafc96bb2": "Windows Hello",
};

/** "Safari on iPhone", from a browser's user agent. Order matters: Chrome and Edge also claim to be Safari. */
export function deviceLabel(userAgent: string): string {
  const match = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(userAgent))?.[1];
  const browser = match([[/Edg/, "Edge"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari|AppleWebKit/, "Safari"]]);
  const device = match([
    [/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Macintosh/, "Mac"], [/Windows/, "Windows"], [/Linux/, "Linux"],
  ]);
  return [browser, device].filter(Boolean).join(" on ") || "Unknown browser";
}

/** The newest reasoning line, as a subtitle for what the agent is doing now. */
export function latestThought(messages: Message[]): string | null {
  const reasoning = messages.findLast((message) => message.kind === "reasoning");
  const line = reasoning?.text.split("\n").find((l) => l.trim())?.replace(/\*\*/g, "").trim();
  return line || null;
}

