import { $ } from "bun";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";

import { KEYCHAIN_ITEM } from "../config";

const home = resolve(process.env.ZANE_HOME || join(import.meta.dir, "../../../.."));
const anchor = join(home, "services/anchor");
const orbit = join(home, "services/orbit");
const envFile = join(home, ".env");

const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const missingEnv = `Missing ${envFile}. Run the installer or copy .env.example.`;

function exec(command: string, ...args: string[]) {
  const file = Bun.which(command);
  if (!file) throw new Error(`Cannot find ${command}.`);
  // Replace the launcher so launchd, signals and interactive terminals work as before.
  if (process.execve) process.execve(file, [file, ...args], process.env);
  process.exit(Bun.spawnSync([file, ...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exitCode);
}

export function start(entry: string) {
  if (!existsSync(envFile)) throw new Error(missingEnv);
  const path = join(anchor, "src", entry);
  if (!existsSync(path)) throw new Error(`Anchor service not found at ${path}.`);
  // Older versions kept a web session token here. Orbit no longer accepts it.
  rmSync(join(home, "credentials.json"), { force: true });
  exec(process.execPath, "--env-file", envFile, path);
}

export function config() {
  if (!existsSync(envFile)) throw new Error(missingEnv);
  exec(process.env.EDITOR || "nano", envFile);
}

export function selfHost() {
  exec("bash", join(home, "bin/self-host.sh"));
}

export async function version() {
  const git = await $`git -C ${home} describe --tags --always`.quiet().nothrow();
  return git.exitCode ? "dev" : git.text().trim();
}

export async function doctor(json: boolean) {
  const checks: { status: string; message: string }[] = [];
  const check = (ok: boolean, message: string) => checks.push({ status: ok ? "pass" : "fail", message });
  const note = (message: string, status = "info") => checks.push({ status, message });

  check(existsSync(home), `ZANE_HOME ${home}`);
  check(existsSync(envFile), envFile);
  check(Bun.semver.satisfies(Bun.version, ">=1.2.21"), `Bun ${Bun.version} (1.2.21 or later, for the Keychain)`);
  const codex = Bun.which("codex");
  check(
    !!codex,
    codex ? (await $`${codex} --version`.quiet().nothrow()).text().trim() || "Codex CLI" : "Codex CLI missing"
  );
  check(existsSync(join(anchor, "src/index.ts")), "Anchor source");
  check(existsSync(join(anchor, "node_modules/citty")), "Anchor dependencies");
  if (env.ANCHOR_ORBIT_URL) {
    check(true, "ANCHOR_ORBIT_URL configured");
    const saved = env.AUTH_URL && (await Bun.secrets.get({ ...KEYCHAIN_ITEM, name: env.AUTH_URL }).catch(() => null));
    if (saved) check(true, "Mac credential in the Keychain");
    else note("Run 'zane login' or 'zane start' to authenticate.", "warn");
  } else note("Local-only mode");

  const localPort = process.env.ANCHOR_PORT || env.ANCHOR_PORT || 8788;
  try {
    const response = await fetch(`http://127.0.0.1:${localPort}/health`, { signal: AbortSignal.timeout(3000) });
    const health = (await response.json()) as { codex: boolean; orbit: string };
    check(response.ok, `Anchor on port ${localPort} (Codex ${health.codex}, Orbit ${health.orbit})`);
  } catch {
    note(`Anchor is not running on port ${localPort}`);
  }
  const ok = checks.every(({ status }) => status !== "fail");
  if (json) console.log(JSON.stringify({ ok, checks }));
  else {
    console.log("Zane Doctor\n");
    for (const { status, message } of checks) console.log(`  [${status}] ${message}`);
    console.log(ok ? "\nAll checks passed." : "\nSome checks failed.");
  }
  if (!ok) process.exitCode = 1;
}

async function retry(label: string, run: () => Promise<unknown>) {
  for (let attempt = 1; ; attempt++) {
    try {
      await run();
      return;
    } catch (error) {
      if (attempt >= 3) throw error;
      console.warn(`${label} failed (attempt ${attempt}/3). Retrying in 3s...`);
      await Bun.sleep(3000);
    }
  }
}

export async function update() {
  if (!existsSync(join(home, ".git"))) throw new Error(`${home} is not a git repository.`);
  const git = (...args: string[]) => $`git -C ${home} ${args}`;
  const install = (dir: string) => retry(`Install in ${dir}`, () => $`bun install --silent`.cwd(dir));
  console.log("Updating Zane...");
  const before = (await git("rev-parse", "--short", "HEAD").quiet()).text().trim();
  if ((await git("status", "--porcelain").quiet()).text()) console.warn("Local changes will be overwritten.");
  await retry("git fetch", () => git("fetch", "--prune", "origin"));
  const remote = await git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD").quiet().nothrow();
  const target = remote.text().trim() || "origin/main";
  await git("show-ref", "--verify", "--quiet", `refs/remotes/${target}`);
  await git("reset", "--hard", "--quiet", target);
  await git("clean", "-fd", "--quiet");
  const after = (await git("rev-parse", "--short", "HEAD").quiet()).text().trim();
  console.log(
    before === after ? `Already up to date (${after} on ${target}).` : `Updated ${before} -> ${after} (${target})`
  );

  if (env.D1_DATABASE_ID) {
    const config = Bun.file(join(orbit, "wrangler.jsonc"));
    await Bun.write(
      config,
      (await config.text()).replace(/"database_id": "[^"]*"/, () => `"database_id": "${env.D1_DATABASE_ID}"`)
    );
  }
  await install(anchor);
  if (env.AUTH_URL) {
    if (!env.VAPID_PUBLIC_KEY) throw new Error(`Missing VAPID_PUBLIC_KEY in ${envFile}. Run 'zane self-host'.`);
    if (env.CLOUDFLARE_ACCOUNT_ID) process.env.CLOUDFLARE_ACCOUNT_ID = env.CLOUDFLARE_ACCOUNT_ID;
    await install(home);
    await $`VAPID_PUBLIC_KEY=${env.VAPID_PUBLIC_KEY} bun run build`.cwd(home);
    await install(orbit);
    // Preserve Wrangler's interactive login even when the CLI's stdin is redirected.
    let tty: number | undefined;
    if (!process.stdin.isTTY) {
      try {
        tty = openSync("/dev/tty", "r");
      } catch {
        // No controlling terminal. Inherit stdin instead.
      }
    }
    try {
      const wrangler = (args: string[], ci = false) => {
        const result = Bun.spawnSync([join(orbit, "node_modules/.bin/wrangler"), ...args], {
          cwd: orbit,
          env: ci ? { ...process.env, CI: "true" } : process.env,
          stdin: tty ?? "inherit",
          stdout: "inherit",
          stderr: "inherit",
        });
        if (result.exitCode !== 0) throw new Error(`Wrangler ${args[0]} failed.`);
      };
      wrangler(["d1", "execute", "zane", "--remote", "--file", "../../migrations/001_create_tables.sql"], true);
      wrangler(["deploy"]);
    } finally {
      if (tty !== undefined) closeSync(tty);
    }
  }
  console.log("Done.");
}

export async function uninstall() {
  if (
    home === homedir() ||
    home === "/" ||
    !existsSync(join(home, "bin/zane")) ||
    !existsSync(join(anchor, "src/index.ts"))
  )
    throw new Error("Invalid ZANE_HOME.");
  if (!confirm(`Remove ${home} and Zane's PATH entries? [y/N]`)) return console.log("Cancelled.");
  if (env.AUTH_URL) {
    await Bun.secrets.delete({ ...KEYCHAIN_ITEM, name: env.AUTH_URL })
      .catch((error) => console.warn("Couldn't remove Zane's Keychain item. Delete it in Keychain Access.", error));
  }
  await $`rm -rf -- ${home}`;
  for (const name of [".zshrc", ".bashrc", ".bash_profile"]) {
    const rc = Bun.file(join(homedir(), name));
    if (!(await rc.exists())) continue;
    const text = await rc.text();
    const updated = text
      .split("\n")
      .filter(
        (line) =>
          line !== `export PATH="${home}/bin:$PATH"` && !/^export (ZANE_HOME=|PATH=.*\$\{?ZANE_HOME\}?\/bin)/.test(line)
      )
      .join("\n");
    if (updated !== text) await Bun.write(rc, updated);
  }
  console.log("Zane uninstalled. Restart your terminal to apply PATH changes.");
}
