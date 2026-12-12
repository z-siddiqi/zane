import type { ModelOption } from "./types";
import { socket } from "./socket.svelte";

class ModelsStore {
  options = $state<ModelOption[]>([]);
  defaultModel = $derived(this.options.find((option) => option.isDefault) ?? this.options[0] ?? null);
  #loaded = false;

  constructor() {
    socket.onConnect(() => this.fetch());
  }

  /** Loads the models once a connection is up. */
  fetch() {
    if (this.#loaded || socket.status !== "connected") return;
    this.#loaded = true;
    socket.request<{ models: ModelOption[] }>("zane.models")
      .then(({ models }) => (this.options = models))
      .catch(() => (this.#loaded = false));
  }
}

export const models = new ModelsStore();
