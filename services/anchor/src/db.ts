import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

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
  return db;
}

let shared: Database | undefined;

export const zaneDb = (): Database => (shared ??= openDb());
