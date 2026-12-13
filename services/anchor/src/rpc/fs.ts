import { homedir } from "node:os";
import { readdir } from "node:fs/promises";
import { dirname } from "node:path";

import type { JsonObject } from "../../../../shared/json";

/** The folders inside `path` (home by default), for picking where a task runs. */
export async function listFolders(params: JsonObject) {
  const raw = params.path;
  const current = typeof raw === "string" && raw.trim() ? raw.trim() : homedir();
  const entries = await readdir(current, { withFileTypes: true });
  const dirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));
  return { dirs, parent: dirname(current), current };
}
