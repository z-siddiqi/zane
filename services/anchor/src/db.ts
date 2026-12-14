import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { isRecord } from "../../../shared/json";

const DB_FILE = join(homedir(), ".local", "share", "zane", "zane.db");

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS wakeups (
    task_id TEXT NOT NULL,
    id TEXT NOT NULL,
    at INTEGER NOT NULL,
    note TEXT NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (task_id, id)
  );
  CREATE TABLE IF NOT EXISTS schedules (
    agent TEXT NOT NULL,
    id TEXT NOT NULL,
    counts_from INTEGER NOT NULL,
    PRIMARY KEY (agent, id)
  );
  CREATE TABLE IF NOT EXISTS schedule_runs (
    agent TEXT NOT NULL,
    id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    started INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS delegations (
    task_id TEXT PRIMARY KEY,
    parent_task_id TEXT NOT NULL,
    from_agent TEXT NOT NULL,
    agent_name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_tokens (
    hash TEXT PRIMARY KEY,
    agent TEXT NOT NULL,
    created INTEGER NOT NULL
  );
`;

export function openDb(file = DB_FILE): Database {
  mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file, { create: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  importJson(db, dirname(file));
  return db;
}

let shared: Database | undefined;

export const zaneDb = (): Database => (shared ??= openDb());

/** One-time import of the old JSON files. Remove once every Mac has run it. */
function importJson(db: Database, dir: string): void {
  const files = ["wakeups.json", "schedules.json", "agent-tokens.json"].map((name) => join(dir, name));
  const [wakeups, schedules, tokens] = files.map((file) => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as unknown;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`[anchor] couldn't import ${file}`, err);
      return undefined;
    }
  });
  if (wakeups === undefined && schedules === undefined && tokens === undefined) return;

  const now = Date.now();
  db.transaction(() => {
    for (const w of Array.isArray(wakeups) ? wakeups : []) {
      if (!isRecord(w) || typeof w.taskId !== "string" || typeof w.id !== "string" || typeof w.at !== "number" || typeof w.note !== "string") continue;
      db.run("INSERT OR IGNORE INTO wakeups (task_id, id, at, note, failures) VALUES (?, ?, ?, ?, ?)",
        [w.taskId, w.id, w.at, w.note, typeof w.failures === "number" ? w.failures : 0]);
    }
    for (const [key, runs] of Object.entries(isRecord(schedules) ? schedules : {})) {
      const split = key.lastIndexOf("#");
      if (split < 0 || !isRecord(runs) || typeof runs.from !== "number") continue;
      const [agent, id, from] = [key.slice(0, split), key.slice(split + 1), runs.from];
      db.run("INSERT OR IGNORE INTO schedules (agent, id, counts_from) VALUES (?, ?, ?)", [agent, id, from]);
      (Array.isArray(runs.runs) ? runs.runs : []).forEach((taskId, i) => {
        if (typeof taskId === "string") db.run("INSERT INTO schedule_runs (agent, id, task_id, started) VALUES (?, ?, ?, ?)", [agent, id, taskId, from - i]);
      });
    }
    for (const [agent, hashes] of Object.entries(isRecord(tokens) ? tokens : {})) {
      (Array.isArray(hashes) ? hashes : []).forEach((hash, i) => {
        if (typeof hash === "string") db.run("INSERT OR IGNORE INTO agent_tokens (hash, agent, created) VALUES (?, ?, ?)", [hash, agent, now - i]);
      });
    }
  })();
  for (const [i, file] of files.entries()) {
    if ([wakeups, schedules, tokens][i] !== undefined) renameSync(file, `${file}.imported`);
  }
}
