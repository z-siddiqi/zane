import { expect, spyOn, test } from "bun:test";

import { createDb } from "./helpers";

const { OrbitRelay } = await import("../src/relay/orbit-relay-do");

const DAY = 24 * 60 * 60 * 1000;
const fromNow = (ms: number) => new Date(Date.now() + ms).toISOString();

class FakeSocket {
  sent: string[] = [];
  closed: string | null = null;
  tags: string[] = [];
  #attachment: unknown = null;

  constructor(role?: "client" | "anchor", credentialId = "") {
    if (!role) return;
    this.tags = [credentialId];
    this.#attachment = {
      role, userId: "u", credentialId, connectionId: credentialId, threads: [],
      anchor: role === "anchor" ? { id: credentialId, hostname: "mac", platform: "darwin", connectedAt: "" } : undefined,
    };
  }
  serializeAttachment(value: unknown) { this.#attachment = structuredClone(value); }
  deserializeAttachment() { return this.#attachment; }
  send(data: string) { this.sent.push(data); }
  close(_code: number, reason: string) { this.closed = reason; }
}

function setup() {
  const { sqlite, d1 } = createDb();
  sqlite.run("INSERT INTO user VALUES ('u', 'zain', 'zain@users.zane.invalid', 0, NULL, '', '')");
  for (const id of ["phone", "laptop"]) {
    sqlite.run("INSERT INTO session VALUES (?, ?, ?, '', '', '', '', 'u')", [id, fromNow(30 * DAY), `token-${id}`]);
  }
  sqlite.run("INSERT INTO mac VALUES ('mac', 'u', 'Studio', 'hash', '', ?, NULL)", [fromNow(DAY / 2)]);

  const phone = new FakeSocket("client", "phone");
  const laptop = new FakeSocket("client", "laptop");
  const mac = new FakeSocket("anchor", "mac");
  const sockets = [phone, laptop, mac];
  const alarm = { at: null as number | null };
  const ctx = {
    setWebSocketAutoResponse() {},
    waitUntil() {},
    // Like Cloudflare, still returns sockets whose close handshake hasn't finished.
    getWebSockets: (tag?: string) => sockets.filter((socket) => !tag || socket.tags.includes(tag)),
    acceptWebSocket(socket: FakeSocket, tags: string[]) {
      socket.tags = tags;
      sockets.push(socket);
    },
    storage: { getAlarm: async () => alarm.at, setAlarm: async (at: number) => void (alarm.at = at) },
  };
  Object.assign(globalThis, {
    WebSocketRequestResponsePair: class {},
    WebSocketPair: class { 0 = new FakeSocket(); 1 = new FakeSocket(); },
  });
  const relay = new OrbitRelay(ctx as any, { DB: d1 } as any);
  const from = (socket: FakeSocket, message: object) => relay.webSocketMessage(socket as any, JSON.stringify(message));
  return { sqlite, d1, relay, phone, laptop, mac, sockets, alarm, from };
}

test("revocation stops live traffic and refuses a pending connection for the same credential", async () => {
  const { sqlite, relay, phone, laptop, mac, from, sockets } = setup();
  await from(phone, { id: 1, method: "zane.task.list" });
  expect(mac.sent).toHaveLength(1);

  sqlite.run("DELETE FROM session WHERE id = 'phone'");
  relay.dropCredential("phone");
  expect([phone.closed, laptop.closed, mac.closed]).toEqual(["Signed out", null, null]);
  await from(phone, { id: 2, method: "zane.task.send" });
  expect(mac.sent).toHaveLength(1);
  await from(mac, { method: "zane.tasks.updated" });
  expect(phone.sent).toEqual([]);
  expect(laptop.sent).toHaveLength(1);

  relay.dropCredential("mac");
  await from(mac, { method: "zane.tasks.updated" });
  expect(laptop.sent.filter((data) => data.includes("zane.tasks.updated"))).toHaveLength(1);

  // The gateway already accepted this session when it was revoked.
  const response = await relay.fetch(new Request("https://orbit/ws/client?clientId=page", {
    headers: { "x-orbit-role": "client", "x-orbit-user-id": "u", "x-orbit-credential-id": "phone" },
  }));
  expect(response.status).toBe(401);
  expect(sockets.at(-1)!.closed).toBe("Signed out");
});

test("the alarm closes expired or unverifiable sockets and renews the others", async () => {
  const { sqlite, d1, relay, phone, laptop, mac, alarm, from } = setup();
  sqlite.run("UPDATE session SET expiresAt = ? WHERE id = 'phone'", [fromNow(-1)]);
  const nextExpiry = fromNow(60_000);
  sqlite.run("UPDATE session SET expiresAt = ? WHERE id = 'laptop'", [nextExpiry]);

  await relay.alarm();
  expect([phone.closed, laptop.closed, mac.closed]).toEqual(["Signed out", null, null]);
  expect(alarm.at).toBe(Date.parse(nextExpiry));
  const { expiresAt } = sqlite.query("SELECT expiresAt FROM mac").get() as { expiresAt: string };
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(80 * DAY);

  // The next check fails for the laptop. The Mac must still get its next alarm.
  alarm.at = null;
  spyOn(d1, "prepare").mockImplementationOnce(() => {
    throw new Error("D1 unavailable");
  });
  await relay.alarm();
  expect([laptop.closed, mac.closed]).toEqual(["Signed out", null]);
  expect(alarm.at).toBeGreaterThan(Date.now());
  await from(laptop, { id: 1, method: "zane.task.list" });
  expect(mac.sent).toHaveLength(0);
});

test("push subscriptions can move between sessions only within the same account", async () => {
  const { sqlite, phone, laptop, from } = setup();
  const subscription = { type: "orbit.push-subscribe", endpoint: "https://push.test/1", p256dh: "key", auth: "auth" };
  const owner = () => (sqlite.query("SELECT sessionId FROM push_subscription").get() as { sessionId: string } | null)?.sessionId;
  await from(phone, subscription);
  expect(owner()).toBe("phone");
  await from(laptop, subscription);
  expect(owner()).toBe("laptop");
  await from(phone, { type: "orbit.push-unsubscribe", endpoint: subscription.endpoint });
  expect(owner()).toBe("laptop");
  sqlite.run("DELETE FROM session WHERE id = 'laptop'");
  expect(owner()).toBeUndefined();

  // Once a different account owns the endpoint, neither ownership nor keys may change.
  sqlite.run("INSERT INTO user VALUES ('other', 'other', 'other@users.zane.invalid', 0, NULL, '', '')");
  sqlite.run("INSERT INTO session VALUES ('other-session', ?, 'other-token', '', '', '', '', 'other')", [fromNow(DAY)]);
  const original = { endpoint: subscription.endpoint, sessionId: "other-session", p256dh: "key", auth: "auth" };
  sqlite.run("INSERT INTO push_subscription VALUES (?, ?, ?, ?)", Object.values(original));

  await from(phone, { ...subscription, p256dh: "new", auth: "new" });

  expect(sqlite.query("SELECT * FROM push_subscription").get()).toEqual(original);
});
