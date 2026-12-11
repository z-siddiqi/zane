import { socket } from "./socket.svelte";
import type { Tool } from "./types";

class ToolsStore {
  list = $state<Tool[]>([]);
  /** Every Codex app installed on the Mac, so agent threads can switch off the ones they weren't given. */
  appIds = $state<string[]>([]);
  error = $state<string | null>(null);
  #loading: Promise<void> | null = null;

  constructor() {
    socket.onConnect(() => void this.fetch());
    // Coming back from ChatGPT's sign-in page: pick up the new status.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && socket.status === "connected") void this.fetch();
    });
  }

  /** Tools the user has added. */
  get added(): Tool[] {
    return this.list.filter((tool) => tool.installed);
  }

  fetch(): Promise<void> {
    this.#loading = socket.request<{ tools: Tool[]; appIds: string[] }>("anchor.tools.list")
      .then((result) => {
        this.list = result.tools;
        this.appIds = result.appIds;
        this.error = null;
      })
      .catch((err) => {
        this.error = err instanceof Error ? err.message : "Couldn't load tools.";
      });
    return this.#loading;
  }

  /** Waits for a successful load (retrying a failed one), so a task never starts before its agent's tools are known. */
  ready(): Promise<void> {
    return this.#loading && !this.error ? this.#loading : this.fetch();
  }

  async search(query: string): Promise<Tool[]> {
    const { tools } = await socket.request<{ tools: Tool[] }>("anchor.tools.search", { query });
    return tools;
  }

  /** Installs the plugin and returns ChatGPT's sign-in page, if it needs one. */
  async install(name: string): Promise<string | null> {
    const { signInUrl } = await socket.request<{ signInUrl: string | null }>("anchor.tools.install", { name });
    await this.fetch();
    return signInUrl;
  }
}

export const tools = new ToolsStore();
