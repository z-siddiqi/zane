import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import type { JsonObject } from "../types";
import { getParamString } from "../utils";

/** Project folders from ZANE_PROJECTS (comma separated). Each keeps its brief and agents in `.zane/`. */
const PROJECT_PATHS = (process.env.ZANE_PROJECTS ?? "")
  .split(",")
  .map((path) => path.trim())
  .filter(Boolean)
  .map((path) => resolve(path));

interface Agent {
  name: string;
  path: string;
  /** First line of the agent's AGENTS.md after its heading. */
  job: string;
  /** Plugin names from tools.json; the agent's threads get only these tools. */
  tools: string[];
}

interface Project {
  name: string;
  path: string;
  /** PROJECT.md, sent to every thread started in the project. */
  brief: string;
  repos: string[];
  agents: Agent[];
}

const exists = (path: string) => stat(path).then(() => true, () => false);
const readText = (path: string) => readFile(path, "utf8").catch(() => "");

/** `# Heading` of a markdown file, and the first line of text after it. */
function parseDoc(text: string): { title: string | null; firstLine: string } {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const title = lines[0]?.startsWith("# ") ? lines[0].slice(2).trim() : null;
  const firstLine = lines.find((line) => !line.startsWith("#")) ?? "";
  return { title, firstLine };
}

async function subdirs(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => join(path, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

async function readTools(path: string): Promise<string[]> {
  try {
    const tools: unknown = JSON.parse(await readFile(join(path, "tools.json"), "utf8"));
    return Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === "string") : [];
  } catch {
    return [];
  }
}

async function readAgent(path: string): Promise<Agent> {
  const { title, firstLine } = parseDoc(await readText(join(path, "AGENTS.md")));
  return { name: title ?? basename(path), path, job: firstLine, tools: await readTools(path) };
}

async function readProject(path: string): Promise<Project> {
  const brief = await readText(join(path, ".zane", "PROJECT.md"));
  // A project is a repo itself, or a folder of repos.
  const repos = (await exists(join(path, ".git")))
    ? [path]
    : (await Promise.all((await subdirs(path)).map(async (dir) => ((await exists(join(dir, ".git"))) ? dir : null))))
      .filter((dir): dir is string => dir !== null);
  const agents = await Promise.all((await subdirs(join(path, ".zane", "agents"))).map(readAgent));
  return { name: parseDoc(brief).title ?? basename(path), path, brief, repos, agents };
}

/**
 * What a task started in `cwd` gets: its project's brief, and if `cwd` is an agent's folder, only
 * that agent's tools. Read from disk, so the phone can't hand a task other instructions or tools.
 */
export async function taskContext(cwd: string): Promise<{ instructions?: string; tools?: string[] }> {
  const path = resolve(cwd);
  const root = PROJECT_PATHS.find((project) => path === project || path.startsWith(`${project}/`));
  if (!root) return {};
  const project = await readProject(root);
  const repos = project.repos.map((repo) => `- ${repo}`).join("\n");
  const instructions = [`You work on ${project.name}, at ${project.path}.`, repos && `Its repos:\n${repos}`, project.brief.trim()]
    .filter(Boolean)
    .join("\n\n");
  const agent = project.agents.find((candidate) => candidate.path === path);
  return { instructions, ...(agent ? { tools: agent.tools } : {}) };
}

export async function handleProjectsList(id: number | string): Promise<JsonObject> {
  const projects = await Promise.all(PROJECT_PATHS.map(readProject));
  return { id, result: { projects } as unknown as JsonObject };
}

export async function handleAgentCreate(id: number | string, params: JsonObject | null): Promise<JsonObject> {
  try {
    const project = resolve(getParamString(params, "project"));
    const name = getParamString(params, "name");
    const job = getParamString(params, "job");
    if (!PROJECT_PATHS.includes(project)) throw new Error("Unknown project");
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!slug) throw new Error("Pick a name with letters or numbers");
    const path = join(project, ".zane", "agents", slug);
    if (await exists(path)) throw new Error(`There's already an agent called ${name}`);
    await mkdir(path, { recursive: true });
    const tools = Array.isArray(params?.tools) ? params.tools.filter((tool) => typeof tool === "string") : [];
    await writeFile(join(path, "AGENTS.md"), `# ${name}\n\n${job}\n`);
    await writeFile(join(path, "tools.json"), `${JSON.stringify(tools)}\n`);
    return { id, result: { agent: (await readAgent(path)) as unknown as JsonObject } };
  } catch (err) {
    return { id, error: { code: -1, message: err instanceof Error ? err.message : "Couldn't create the agent" } };
  }
}
