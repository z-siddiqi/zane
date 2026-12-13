import { socket } from "./socket.svelte";
import type { Tool } from "./types";

class ToolsStore {
  list = $state<Tool[]>([]);
  error = $state<string | null>(null);

  constructor() {
    const unsubscribe = socket.onConnect(() => void this.fetch());
    // Coming back from ChatGPT's sign-in page: pick up the new status.
    const refresh = () => {
      if (document.visibilityState === "visible" && socket.status === "connected") void this.fetch();
    };
    document.addEventListener("visibilitychange", refresh);
    import.meta.hot?.dispose(() => {
      unsubscribe();
      document.removeEventListener("visibilitychange", refresh);
    });
  }

  /** Tools the user has added. */
  get added(): Tool[] {
    return this.list.filter((tool) => tool.installed);
  }

  async fetch(): Promise<void> {
    try {
      const { tools } = await socket.request<{ tools: Tool[] }>("zane.tools.list");
      this.list = tools;
      this.error = null;
    } catch (err) {
      if (socket.isHealthy) this.error = err instanceof Error ? err.message : "Couldn't load tools.";
    }
  }

  async search(query: string): Promise<Tool[]> {
    const { tools } = await socket.request<{ tools: Tool[] }>("zane.tools.search", { query });
    return tools;
  }

  async install(name: string) {
    await socket.request("zane.tools.install", { name });
    await this.fetch();
  }
}

export const tools = new ToolsStore();
