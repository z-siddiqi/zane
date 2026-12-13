import { ORBIT_URL, FORCE_LOGIN, sessionToken, setSessionToken } from "./config";
import { loadCredentials } from "./auth/credentials";
import { deviceLogin } from "./auth/device";
import { connectOrbit, preflightOrbitConnection, sendToOrbit, subscribeToThread } from "./orbit";
import { connectCodex, onAppServerMessage } from "./app-server";
import { CodexEngine } from "./engines/codex";
import { serveLocal } from "./http";
import { createRouter } from "./rpc/router";
import { createSchedules, startTicker } from "./schedules";
import { createTasks } from "./tasks";
import { extractThreadId } from "./utils";

function broadcast(message: unknown) {
  const payload = JSON.stringify(message);
  server.publish("phones", payload);
  sendToOrbit(payload);
}

const engine = new CodexEngine();
const tasks = createTasks(engine, broadcast);
const schedules = createSchedules(tasks, engine, broadcast);
const answerClient = createRouter({ ...tasks.handlers, ...schedules.handlers });
const server = serveLocal(answerClient);

if (ORBIT_URL) {
  onAppServerMessage((message) => {
    const threadId = extractThreadId(message);
    if (threadId) subscribeToThread(threadId);
  });
}
startTicker(schedules.tick);
connectCodex();

async function startup() {
  const saved = await loadCredentials();
  if (saved) setSessionToken(saved.sessionToken);

  const needsLogin = ORBIT_URL && (!sessionToken || FORCE_LOGIN);

  console.log(`\nZane Anchor`);
  console.log(`  Local:     http://localhost:${server.port}`);
  console.log(`  WebSocket: ws://localhost:${server.port}/ws`);

  if (needsLogin) {
    const ok = await deviceLogin();
    if (!ok) {
      console.log(`  Orbit:     not connected (login required)`);
      console.log();
      return;
    }
  }

  if (ORBIT_URL) {
    const preflight = await preflightOrbitConnection();
    if (!preflight.ok) {
      if (preflight.kind === "auth") {
        console.error(`[anchor] Orbit authentication failed: ${preflight.detail}`);
        console.error("[anchor] Run 'zane login' and then retry 'zane start'.");
        process.exit(1);
      }
      if (preflight.kind === "config") {
        console.error(`[anchor] Orbit configuration failed: ${preflight.detail}`);
        console.error("[anchor] Check ANCHOR_ORBIT_URL/AUTH_URL in your .env.");
        process.exit(1);
      }
      console.warn(`[anchor] Orbit preflight warning: ${preflight.detail}`);
      console.warn("[anchor] Continuing startup; Orbit may reconnect automatically.");
    }

    console.log(`  Orbit:     ${ORBIT_URL}`);
  } else {
    console.log(`  Orbit:     disabled (local-only mode)`);
  }
  console.log();

  connectOrbit(answerClient);
}

void startup();
