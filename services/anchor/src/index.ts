import { AUTH_URL, KEYCHAIN_ITEM, ORBIT_URL } from "./config";
import { deviceLogin } from "./auth/device";
import { connectOrbit, orbitConnected, preflightOrbitConnection, sendToOrbit, subscribeToThread } from "./orbit";
import { connectCodex, onAppServerMessage } from "./app-server";
import { CodexEngine } from "./engines/codex";
import { serveLocal } from "./http";
import { createDelegation } from "./delegation";
import { createMcp } from "./mcp";
import { createRouter } from "./rpc/router";
import { createSchedules, startTicker } from "./schedules";
import { createTasks } from "./tasks";
import { createWakeups } from "./wakeups";
import { extractThreadId } from "./utils";

function broadcast(message: unknown) {
  const payload = JSON.stringify(message);
  server.publish("phones", payload);
  sendToOrbit(payload);
}

const engine = new CodexEngine();
const tasks = createTasks(engine, broadcast);
const schedules = createSchedules(tasks, engine, broadcast);
const wakeups = createWakeups((taskId, text) => tasks.send(taskId, text, []), engine, broadcast);
const delegation = createDelegation(tasks, engine, broadcast);
const answerClient = createRouter({ ...tasks.handlers, ...schedules.handlers, ...wakeups.handlers, ...delegation.handlers });
// Pushes go through Orbit; without it the phone would never hear.
const cantPush = () => (!ORBIT_URL ? "this Mac runs Zane in local mode, without push"
  : orbitConnected() ? null : "Anchor isn't connected to Orbit right now");
const server = serveLocal(answerClient, createMcp({ engine, broadcast, cantPush, wakeups, delegation }));

if (ORBIT_URL) {
  onAppServerMessage((message) => {
    const threadId = extractThreadId(message);
    if (threadId) subscribeToThread(threadId);
  });
}
startTicker(async () => {
  await Promise.all([schedules.tick(), wakeups.tick()]);
});
connectCodex();

console.log(`\nZane Anchor`);
console.log(`  Local:     http://localhost:${server.port}`);
console.log(`  WebSocket: ws://localhost:${server.port}/ws`);
if (ORBIT_URL) void startOrbit();
else console.log("  Orbit:     disabled (local-only mode)\n");

async function startOrbit() {
  let saved: string | null = null;
  try {
    if (AUTH_URL) saved = await Bun.secrets.get(KEYCHAIN_ITEM);
  } catch (err) {
    console.error("[anchor] Couldn't read the Keychain. Unlock it, then restart Anchor. Local access stays available.", err);
    return;
  }
  const token = saved || await deviceLogin();
  if (!token) {
    console.log("  Orbit:     not connected (login required)\n");
    return;
  }

  const headers = { authorization: `Bearer ${token}` };
  const issue = await preflightOrbitConnection(headers);
  // Exiting here makes launchd restart a healthy local Anchor with the same bad settings.
  if (issue && issue.kind !== "network") {
    const fix = issue.kind === "auth" ? "Run 'zane login'" : "Check ANCHOR_ORBIT_URL and AUTH_URL in .env";
    console.error(`[anchor] Orbit ${issue.kind} failed: ${issue.detail}. ${fix}, then restart Anchor. Local access stays available.`);
    return;
  }
  if (issue) console.warn(`[anchor] Orbit preflight warning: ${issue.detail}. Continuing with automatic reconnect.`);

  console.log(`  Orbit:     ${ORBIT_URL}\n`);
  connectOrbit(answerClient, headers);
}
