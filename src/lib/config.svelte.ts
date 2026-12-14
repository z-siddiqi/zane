import { auth } from "./auth.svelte";

const STORAGE_KEY = "zane_config";
const DEFAULT_ORBIT_URL = typeof location === "undefined"
  ? ""
  : `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/client`;

interface SavedConfig {
  local?: string;
}

function loadConfig(): SavedConfig {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

class ConfigStore {
  #saved = $state<SavedConfig>(loadConfig());

  /** Orbit is the host serving this page; only the Mac's address is ever typed. */
  get url() {
    return auth.isLocalMode ? this.#saved.local ?? "" : DEFAULT_ORBIT_URL;
  }

  set url(value: string) {
    this.#saved.local = value;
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
