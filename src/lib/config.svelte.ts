const STORE_KEY = "__zane_config_store__";
const STORAGE_KEY = "zane_config";

const ORBIT_URL = import.meta.env.ZANE_ORBIT_URL;
// Orbit serves the app in production (""), so the relay is on the page's own host.
const DEFAULT_WS_URL =
  ORBIT_URL === null || typeof location === "undefined"
    ? ""
    : `${(ORBIT_URL || location.origin).replace(/^http/, "ws")}/ws/client`;

interface SavedConfig {
  url: string;
}

class ConfigStore {
  #url = $state(DEFAULT_WS_URL);

  constructor() {
    this.#load();
  }

  get url() {
    return this.#url;
  }
  set url(value: string) {
    this.#url = value;
    this.#save();
  }

  #load() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const data = JSON.parse(saved) as SavedConfig;
        this.#url = data.url || this.#url;
      }
    } catch {
      // ignore
    }
  }

  #save() {
    try {
      const data: SavedConfig = {
        url: this.#url,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }
}

function getStore(): ConfigStore {
  const global = globalThis as Record<string, unknown>;
  if (!global[STORE_KEY]) {
    global[STORE_KEY] = new ConfigStore();
  }
  return global[STORE_KEY] as ConfigStore;
}

export const config = getStore();
