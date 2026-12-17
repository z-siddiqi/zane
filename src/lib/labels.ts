import type { Message, MessageKind } from "./types";

/** Transcript items shown as steps rather than as conversation. */
const STEP_KINDS = new Set<MessageKind>(["command", "file", "mcp", "web", "review", "collab", "agentActivity", "result", "hook", "sleep", "wait", "terminal"]);

type StepState = "running" | "done" | "failed" | "waiting";

export interface Step {
  id: string;
  /** Plain-language label for the step. */
  title: string;
  /** The raw truth: the command, path or query. */
  detail: string;
  state: StepState;
  /** The full output or diff, for expanding a step. */
  body: string;
  added?: number;
  removed?: number;
}

type ChatBlock = { kind: "message"; message: Message } | { kind: "steps"; id: string; steps: Step[] };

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
  if (/\b(test|pytest|jest|vitest)\b/.test(command)) return "Ran the tests";
  if (["rg", "grep", "ag", "ack"].includes(program)) return "Searched the code";
  if (["find", "fd"].includes(program)) return "Looked for files";
  if (["cat", "sed", "head", "tail", "nl", "less", "bat"].includes(program)) {
    return `Read ${basename(command.split(/\s+/).at(-1)?.replace(/^['"]|['"]$/g, "") ?? "a file")}`;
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
  const step = (title: string, detail: string, extra: Partial<Step> = {}): Step => ({
    id: message.id, title, detail, state: stepState(message, waiting), body, ...extra,
  });

  switch (message.kind) {
    case "command": {
      const command = first.replace(/^\$ /, "");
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
    case "agentActivity":
      return step(first, body, { body: "" });
    case "result":
      return step(first ? `Result from ${first}` : "Tool result", first);
    case "hook":
      return step("Hook instructions", message.text, { body: "" });
    case "sleep":
      return step(`${message.streaming ? "Waiting" : "Waited"} ${first}`, first);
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
export function chatBlocks(messages: Message[], waitingOn: Set<string> = new Set()): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  for (const message of messages) {
    if (message.kind === "reasoning") continue;
    if (message.kind && STEP_KINDS.has(message.kind)) {
      const last = blocks.at(-1);
      if (last?.kind === "steps") last.steps.push(stepOf(message, waitingOn.has(message.id)));
      else blocks.push({ kind: "steps", id: `steps-${message.id}`, steps: [stepOf(message, waitingOn.has(message.id))] });
      // A tool's screenshots show in the conversation, not folded into the step.
      if (message.images) blocks.push({ kind: "message", message: { ...message, id: `${message.id}-images`, role: "assistant", kind: "image", text: "" } });
      continue;
    }
    blocks.push({ kind: "message", message });
  }
  return blocks;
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

