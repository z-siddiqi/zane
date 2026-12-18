import { $ } from "bun";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseEnv } from "node:util";

import { KEYCHAIN_ITEM } from "../config";

const home = resolve(process.env.ZANE_HOME || join(import.meta.dir, "../../../.."));
const anchor = join(home, "services/anchor");
const orbit = join(home, "services/orbit");
const envFile = join(home, ".env");
const missingEnv = `Missing ${envFile}. Run 'zane setup'.`;

const LABEL = "com.zane.anchor";
const plist = join(homedir(), "Library/LaunchAgents", `${LABEL}.plist`);
const service = `gui/${process.getuid?.()}/${LABEL}`;

let env = readEnv();

function readEnv() {
  return existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
}

// Sets keys in .env (uncommenting them if present), creating it from .env.example.
function writeEnv(values: Record<string, string>) {
  let text = readFileSync(existsSync(envFile) ? envFile : join(home, ".env.example"), "utf8");
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const existing = new RegExp(`^#? ?${key}=.*$`, "m");
    text = existing.test(text) ? text.replace(existing, () => line) : `${text.trimEnd()}\n${line}\n`;
  }
  writeFileSync(envFile, text);
  chmodSync(envFile, 0o600);
  env = readEnv();
}

function exec(command: string, ...args: string[]) {
  const file = Bun.which(command);
  if (!file) throw new Error(`Cannot find ${command}.`);
  // Replace the launcher so launchd, signals and interactive terminals work as before.
  if (process.execve) process.execve(file, [file, ...args], process.env);
  process.exit(Bun.spawnSync([file, ...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exitCode);
}

function requireTerminal() {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal.");
}

async function retry<T>(label: string, run: () => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 3) throw error;
      console.warn(`${label} failed (attempt ${attempt}/3). Retrying in 3s...`);
      await Bun.sleep(3000);
    }
  }
}

const install = (dir: string) => retry(`Install in ${dir}`, () => $`bun install --silent`.cwd(dir));

export function start() {
  if (!existsSync(envFile)) throw new Error(missingEnv);
  if (process.env.XPC_SERVICE_NAME !== LABEL && serviceLoaded())
    throw new Error("Anchor already runs in the background. Run 'zane service off' to stop it.");
  const path = join(anchor, "src/index.ts");
  if (!existsSync(path)) throw new Error(`Anchor service not found at ${path}.`);
  // Older versions kept a web session token here. Orbit no longer accepts it.
  rmSync(join(home, "credentials.json"), { force: true });
  exec(process.execPath, "--env-file", envFile, path);
}

function signIn() {
  const path = join(anchor, "src/auth/device.ts");
  return Bun.spawnSync([process.execPath, "--env-file", envFile, path], { stdio: ["inherit", "inherit", "inherit"] })
    .success;
}

export function login() {
  if (!existsSync(envFile)) throw new Error(missingEnv);
  if (!signIn()) process.exit(1);
  if (serviceLoaded()) restartService();
  else console.log("Restart Anchor to use the new credentials.");
}

export function config() {
  if (!existsSync(envFile)) throw new Error(missingEnv);
  exec(process.env.EDITOR || "nano", envFile);
}

export async function version() {
  const git = await $`git -C ${home} describe --tags --always`.quiet().nothrow();
  return git.exitCode ? "dev" : git.text().trim();
}

const savedCredential = () =>
  env.AUTH_URL ? Bun.secrets.get({ ...KEYCHAIN_ITEM, name: env.AUTH_URL }).catch(() => null) : null;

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
    if (await savedCredential()) check(true, "Mac credential in the Keychain");
    else note("Run 'zane login' or 'zane start' to authenticate.", "warn");
  } else note("Local-only mode");
  note(serviceLoaded() ? "Runs in the background (zane service)" : "Background service off");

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

// ── Cloudflare ──────────────────────────────────

const wranglerBin = join(orbit, "node_modules/.bin/wrangler");

// CI keeps Wrangler from prompting and from writing provisioned IDs into the tracked config.
function wrangler(args: string[], options: { input?: string; env?: Record<string, string> } = {}) {
  const { success } = Bun.spawnSync([wranglerBin, ...args], {
    cwd: orbit,
    env: { ...process.env, CI: "true", ...options.env },
    stdio: [options.input === undefined ? "inherit" : Buffer.from(options.input), "inherit", "inherit"],
  });
  if (!success) throw new Error(`wrangler ${args.join(" ")} failed.`);
}

// Builds the web app, deploys Orbit with it, then migrates. Deploy goes first because it creates
// the database on a fresh account. Returns the workers.dev URL.
async function deploy(vapidPublicKey: string) {
  await install(orbit);
  process.env.CLOUDFLARE_ACCOUNT_ID = await cloudflareAccount();
  await install(home);
  await $`bun run build`.cwd(home).env({ ...process.env, VAPID_PUBLIC_KEY: vapidPublicKey });
  const output = join(tmpdir(), `zane-deploy-${process.pid}.json`);
  try {
    wrangler(["deploy"], { env: { WRANGLER_OUTPUT_FILE_PATH: output } });
    const entries = readFileSync(output, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const targets: string[] = entries.find((entry) => entry.type === "deploy")?.targets ?? [];
    wrangler(["d1", "migrations", "apply", "zane", "--remote"]);
    return targets.find((url) => url.endsWith(".workers.dev"));
  } finally {
    rmSync(output, { force: true });
  }
}

async function cloudflareAccount() {
  const whoami = () => $`${wranglerBin} whoami --json`.cwd(orbit).quiet().nothrow();
  let result = await whoami();
  if (result.exitCode) {
    console.log("Sign in to Cloudflare:");
    Bun.spawnSync([wranglerBin, "login"], { cwd: orbit, stdio: ["inherit", "inherit", "inherit"] });
    result = await whoami();
    if (result.exitCode) throw new Error("Cloudflare sign-in failed. Run 'zane self-host' to try again.");
  }
  const saved = process.env.CLOUDFLARE_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID;
  if (saved) return saved;
  const { accounts = [] } = result.json() as { accounts?: { id: string; name: string }[] };
  if (accounts.length <= 1) {
    if (!accounts[0]) throw new Error("No Cloudflare accounts found.");
    return accounts[0].id;
  }
  accounts.forEach(({ name }, i) => console.log(`  ${i + 1}) ${name}`));
  for (;;) {
    const answer = prompt(`Deploy to which account? [1-${accounts.length}]`);
    if (answer === null) throw new Error("No account chosen.");
    const account = accounts[Number(answer) - 1];
    if (account) return account.id;
  }
}

async function vapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    publicKey: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url"),
    privateKey: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d!,
  };
}

export async function selfHost() {
  requireTerminal();
  if (env.AUTH_URL && !confirm(`Zane is already deployed to ${env.AUTH_URL}. Deploying again makes new keys, so you sign in again and turn notifications back on. Continue?`))
    return;
  console.log("Deploying Orbit and the web app to your Cloudflare account.\n");
  const vapid = await vapidKeys();
  const url = await deploy(vapid.publicKey);
  if (!url) throw new Error("Couldn't find Orbit's workers.dev URL in Wrangler's output.");

  wrangler(["secret", "bulk"], {
    input: JSON.stringify({
      BETTER_AUTH_SECRET: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: `mailto:admin@${new URL(url).host}`,
    }),
  });
  writeEnv({
    ANCHOR_ORBIT_URL: `${url.replace(/^https:/, "wss:")}/ws/anchor`,
    AUTH_URL: url,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID!,
  });
  console.log(`\nZane is live at ${url}. Open it and create your account, then sign this Mac in.\n`);
}

async function setupLocal() {
  if (!existsSync(envFile)) writeEnv({});
  if (!confirm("Let phones on your network connect to this Mac?")) return;
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  writeEnv({ ANCHOR_HOST: "0.0.0.0", ANCHOR_TOKEN: token });
  await install(home);
  const ip = (await $`ipconfig getifaddr en0`.quiet().nothrow()).text().trim() || "<your-mac-ip>";
  console.log(`
  1. Start the web app:  cd ${home} && bun dev -- --host 0.0.0.0
  2. On your phone open: http://${ip}:5173
  3. In Settings, set Anchor URL to: ws://${ip}:${env.ANCHOR_PORT || 8788}/ws?token=${token}
`);
}

export async function setup() {
  requireTerminal();
  if (confirm("Deploy Zane to your Cloudflare account, so you can use it from anywhere?")) await selfHost();
  else await setupLocal();
  if (confirm("Keep Anchor running in the background, starting at login?")) await serviceOn();
  else console.log("Run 'zane start' to start Anchor.");
}

// ── Updates ─────────────────────────────────────

export async function update() {
  if (!existsSync(join(home, ".git"))) throw new Error(`${home} is not a git repository.`);
  const git = (...args: string[]) => $`git -C ${home} ${args}`.quiet();
  const tags = await retry("git ls-remote", () => git("ls-remote", "--tags", "--refs", "--sort=-v:refname", "origin", "v*"));
  const tag = tags.text().split("\n")[0]?.split("refs/tags/")[1];
  if (!tag) throw new Error("No releases found.");
  const current = await version();
  if (current === tag) console.log(`Already on ${tag}.`);
  else {
    if ((await git("status", "--porcelain")).text()) console.warn("Local changes will be overwritten.");
    await retry("git fetch", () => git("fetch", "--depth", "1", "--force", "origin", "tag", tag));
    await git("checkout", "--force", "--detach", tag);
    await git("clean", "-fd");
    console.log(`Updated ${current} -> ${tag}`);
  }

  await install(anchor);
  if (env.AUTH_URL) {
    if (!env.VAPID_PUBLIC_KEY) throw new Error(`Missing VAPID_PUBLIC_KEY in ${envFile}. Run 'zane self-host'.`);
    await deploy(env.VAPID_PUBLIC_KEY);
  }
  if (serviceLoaded()) restartService();
  console.log("Done.");
}

// ── Background service (launchd) ────────────────

function launchctl(...args: string[]) {
  return Bun.spawnSync(["launchctl", ...args], { stdout: "ignore", stderr: "pipe" });
}

function serviceLoaded() {
  return launchctl("print", service).success;
}

function restartService() {
  launchctl("kickstart", "-k", service);
  console.log("Restarted Anchor in the background.");
}

export async function serviceOn() {
  if (!existsSync(envFile)) throw new Error(missingEnv);
  // Anchor can't show a sign-in code from the background, so sign in here first.
  if (env.ANCHOR_ORBIT_URL && !(await savedCredential()) && !signIn()) process.exit(1);
  // launchd starts with a bare PATH. Keep this shell's, so Anchor finds Bun and Codex.
  const path = [...new Set([dirname(process.execPath), ...(process.env.PATH ?? "").split(":")])].join(":");
  const logs = join(home, "logs");
  mkdirSync(logs, { recursive: true });
  mkdirSync(dirname(plist), { recursive: true });
  const template = readFileSync(join(anchor, `${LABEL}.plist`), "utf8");
  writeFileSync(plist, template.replaceAll("__HOME__", Bun.escapeHTML(home)).replaceAll("__PATH__", Bun.escapeHTML(path)));
  launchctl("bootout", service);
  // A `launchctl disable` outlives the plist, and bootout finishes in the background.
  launchctl("enable", service);
  await retry("Starting Anchor", async () => {
    const loaded = launchctl("bootstrap", `gui/${process.getuid?.()}`, plist);
    if (!loaded.success) throw new Error(`launchctl couldn't start Anchor: ${loaded.stderr.toString().trim()}`);
  });
  console.log(`Anchor runs in the background and starts at login. Logs: ${logs}`);
}

export function serviceOff() {
  launchctl("bootout", service);
  rmSync(plist, { force: true });
  console.log("Anchor no longer runs in the background.");
}

export async function uninstall() {
  if (
    home === homedir() ||
    home === "/" ||
    !existsSync(join(home, "bin/zane")) ||
    !existsSync(join(anchor, "src/index.ts"))
  )
    throw new Error("Invalid ZANE_HOME.");
  if (!confirm(`Remove ${home} and Zane's PATH entries?`)) return console.log("Cancelled.");
  if (existsSync(plist)) serviceOff();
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
          line !== "# Zane" &&
          line !== `export PATH="${home}/bin:$PATH"` &&
          !/^export (ZANE_HOME=|PATH=.*\$\{?ZANE_HOME\}?\/bin)/.test(line)
      )
      .join("\n");
    if (updated !== text) await Bun.write(rc, updated);
  }
  console.log("Zane uninstalled. Restart your terminal to apply PATH changes.");
}
