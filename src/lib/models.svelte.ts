import type { ModelOption } from "./types";
import { socket } from "./socket.svelte";

class ModelsStore {
  options = $state<ModelOption[]>([]);
  defaultModel = $derived(this.options.find((option) => option.isDefault) ?? this.options[0] ?? null);

  constructor() {
    const unsubscribe = socket.onConnect(() => void this.#fetch());
    import.meta.hot?.dispose(unsubscribe);
  }

  async #fetch() {
    try {
      const { models } = await socket.request<{ models: ModelOption[] }>("zane.models");
      this.options = models;
    } catch (err) {
      if (socket.isHealthy) console.warn("Couldn't load models", err);
    }
  }
}

export const models = new ModelsStore();
