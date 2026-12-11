import { socket } from "./socket.svelte";
import type { Agent, Project } from "./types";

class ProjectsStore {
  list = $state<Project[]>([]);

  constructor() {
    socket.onConnect(() => void this.fetch());
  }

  async fetch() {
    try {
      const result = await socket.request<{ projects: Project[] }>("anchor.projects.list");
      this.list = result.projects;
    } catch (error) {
      console.warn("Failed to list projects:", error);
    }
  }

  /** Writes the agent's AGENTS.md on the Mac and returns it. */
  async createAgent(project: Project, name: string, job: string, tools: string[]): Promise<Agent> {
    const { agent } = await socket.request<{ agent: Agent }>("anchor.agents.create", { project: project.path, name, job, tools });
    this.list = this.list.map((p) => (p.path === project.path ? { ...p, agents: [...p.agents, agent] } : p));
    return agent;
  }
}

export const projects = new ProjectsStore();
