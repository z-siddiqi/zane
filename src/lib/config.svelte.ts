import { auth } from "./auth.svelte";

const STORAGE_KEY = "zane_config";
const DEFAULT_ORBIT_URL = typeof location === "undefined"
  ? ""
  : `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/client`;

interface SavedConfig {
  local?: string;
  orbit?: string;
  /** Older versions saved one URL for both modes. */
  url?: string;
}

function loadConfig(): SavedConfig {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

class ConfigStore {
  #saved = $state<SavedConfig>({});

  constructor() {
    const { local, orbit, url } = loadConfig();
    this.#saved = {
      local: local ?? (auth.isLocalMode ? url : undefined),
      orbit: orbit ?? (auth.isLocalMode ? undefined : url),
    };
    if (url !== undefined) this.#save();
  }

  get url() {
    if (auth.isLocalMode) return this.#saved.local ?? "";
    return this.#saved.orbit?.trim() || DEFAULT_ORBIT_URL;
  }

  set url(value: string) {
    this.#saved[auth.isLocalMode ? "local" : "orbit"] = value;
    this.#save();
  }

  #save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.#saved));
    } catch {
      // The URL still works for this page if storage is unavailable.
    }
  }
}

export const config = new ConfigStore();
