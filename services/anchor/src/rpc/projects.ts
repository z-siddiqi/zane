import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import type { Agent, Project } from "../../../../shared/api";
import { isRecord, type JsonObject } from "../../../../shared/json";
import { getParamString } from "../utils";

/** Project folders from ZANE_PROJECTS (comma separated). Each keeps its brief and agents in `.zane/`. */
const PROJECT_PATHS = (process.env.ZANE_PROJECTS ?? "")
  .split(",")
  .map((path) => path.trim())
  .filter(Boolean)
  .map((path) => resolve(path));

/** The tool that lets an agent's tasks reach the network; every other task is offline. */
export const INTERNET = "internet";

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

/**
 * An agent's grants: `<agent>.json` beside its folder, `{ tools, schedules }`. Outside the folder its
 * tasks may write, so an agent can't change what it's allowed to do.
 */
export async function readGrants(agent: string): Promise<JsonObject> {
  try {
    const grants: unknown = JSON.parse(await readFile(`${agent}.json`, "utf8"));
    return isRecord(grants) ? grants : {};
  } catch {
    return {};
  }
}

export async function writeGrants(agent: string, update: Record<string, unknown>): Promise<void> {
  await writeFile(`${agent}.json`, `${JSON.stringify({ ...(await readGrants(agent)), ...update }, null, 2)}\n`);
}

async function readTools(path: string): Promise<string[]> {
  const { tools } = await readGrants(path);
  return Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === "string") : [];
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
export async function taskContext(cwd: string): Promise<{ instructions?: string; tools?: string[]; network?: boolean }> {
  const path = resolve(cwd);
  const root = PROJECT_PATHS.find((project) => path === project || path.startsWith(`${project}/`));
  if (!root) return {};
  const project = await readProject(root);
  const repos = project.repos.map((repo) => `- ${repo}`).join("\n");
  const instructions = [`You work on ${project.name}, at ${project.path}.`, repos && `Its repos:\n${repos}`, project.brief.trim()]
    .filter(Boolean)
    .join("\n\n");
  const agent = project.agents.find((candidate) => candidate.path === path);
  return { instructions, ...(agent ? { tools: agent.tools, network: agent.tools.includes(INTERNET) } : {}) };
}

export async function listProjects() {
  return { projects: await Promise.all(PROJECT_PATHS.map(readProject)) };
}

export async function createAgent(params: JsonObject) {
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
  await writeGrants(path, { tools });
  return { agent: await readAgent(path) };
}
