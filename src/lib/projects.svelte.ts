import { socket } from "./socket.svelte";
import type { Scope } from "./home";
import type { Agent, Project } from "../../shared/api";

class ProjectsStore {
  list = $state<Project[]>([]);
  loaded = $state(false);
  scope = $state<Scope>("all");

  constructor() {
    const unsubscribe = socket.onConnect(() => void this.fetch());
    import.meta.hot?.dispose(unsubscribe);
  }

  async fetch() {
    try {
      const result = await socket.request("zane.projects.list");
      this.list = result.projects;
    } catch (error) {
      console.warn("Failed to list projects:", error);
    }
    this.loaded = true;
  }

  /** Writes the agent's AGENTS.md on the Mac and returns it. */
  async createAgent(project: Project, name: string, job: string, tools: string[]): Promise<Agent> {
    const { agent } = await socket.request("zane.agents.create", { project: project.path, name, job, tools });
    this.list = this.list.map((p) => (p.path === project.path ? { ...p, agents: [...p.agents, agent] } : p));
    return agent;
  }
}

export const projects = new ProjectsStore();
