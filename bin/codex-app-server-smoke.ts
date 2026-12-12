// `zane doctor`: can Anchor reach the Codex daemon and initialize with it?
const timeoutMs = Number(process.env.ZANE_SMOKE_TIMEOUT_MS ?? 10_000);
setTimeout(() => fail(`timed out after ${timeoutMs}ms`), timeoutMs);

function fail(message: string): never {
  console.error(`codex daemon check failed: ${message}`);
  process.exit(1);
}

async function run(cmd: string[]): Promise<string> {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) fail(`${cmd.slice(1).join(" ")}: ${err.trim() || `exit ${code}`}`);
  return out;
}

await run(["codex", "app-server", "daemon", "start"]);
const { socketPath } = JSON.parse(await run(["codex", "app-server", "daemon", "version"])) as { socketPath?: string };
if (!socketPath) fail("the daemon didn't report its socket");

const ws = new WebSocket(`ws+unix://${socketPath}`);
ws.onerror = () => fail(`couldn't connect to ${socketPath}`);
ws.onopen = () => ws.send(JSON.stringify({
  id: 1,
  method: "initialize",
  params: { clientInfo: { name: "zane_doctor", title: "Zane Doctor", version: "dev" }, capabilities: { experimentalApi: true } },
}));
ws.onmessage = (event) => {
  const reply = JSON.parse(String(event.data)) as { id?: unknown; error?: { message?: string } };
  if (reply.id !== 1) return;
  if (reply.error) fail(reply.error.message ?? "initialize failed");
  console.log("codex daemon initialized");
  process.exit(0);
};
