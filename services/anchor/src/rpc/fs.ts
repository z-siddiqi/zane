import { homedir } from "node:os";
import { readdir } from "node:fs/promises";
import { dirname } from "node:path";

import type { Checked } from "./methods";

/** The folders inside `path` (home by default), for picking where a task runs. */
export async function listFolders({ path }: Checked<"zane.folders.list">) {
  const current = path || homedir();
  const entries = await readdir(current, { withFileTypes: true });
  const dirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));
  return { dirs, parent: dirname(current), current };
}
