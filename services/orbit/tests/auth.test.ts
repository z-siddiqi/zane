import { expect, test } from "bun:test";

import { createBrowser, createDb, createPasskey, MIGRATION, ORIGIN } from "./helpers";

const { default: orbit } = await import("../src/index");

const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

async function setup() {
  const { sqlite, d1 } = createDb();
  const dropped: string[] = [];
  const env = {
    DB: d1,
    BETTER_AUTH_SECRET: "a-test-secret-that-is-long-enough-to-sign-with",
    ORBIT_DO: { getByName: () => ({ dropCredential: async (id: string) => void dropped.push(id) }) },
  } as any;
  const fetchOrbit = (request: Request) => orbit.fetch(request, env);
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await fetchOrbit(new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }));
    return { status: response.status, data: await response.json().catch(() => null) as any };
  };
  /** 426 means the credential was accepted and only the upgrade is missing. */
  const socketStatus = async (path: string, headers: Record<string, string>) =>
    (await fetchOrbit(new Request(`${ORIGIN}${path}`, { headers }))).status;

  const passkey = createPasskey();
  const phone = createBrowser(fetchOrbit);
  expect((await phone.register(passkey, "zain")).status).toBe(200);

  /** Approves a device login on the phone, then collects the Mac's token. */
  const connectMac = async (name: string, key = passkey) => {
    const { data: code } = await post("/auth/device/code", { client_id: "zane-anchor" });
    await phone.request(`/auth/device?user_code=${code.user_code}`);
    await phone.confirm(key);
    expect((await phone.request("/auth/device/approve", { userCode: code.user_code })).status).toBe(200);
    const { data } = await post(
      "/auth/mac/token",
      { grant_type: GRANT_TYPE, client_id: "zane-anchor", device_code: code.device_code, name }
    );
    return data.access_token as string;
  };
  return { sqlite, dropped, fetchOrbit, post, socketStatus, passkey, phone, connectMac };
}

test("session tokens stay in a secure HttpOnly cookie, whatever a page requests", async () => {
  const { sqlite, fetchOrbit, socketStatus, passkey, phone } = await setup();
  const laptop = createBrowser(fetchOrbit);
  expect((await laptop.signIn(passkey)).data.user.name).toBe("zain");
  expect((await laptop.request("/auth/get-session")).data.user.name).toBe("zain");
  expect((await laptop.request("/auth/session/list")).data).toHaveLength(2);
  expect((await laptop.request("/auth/list-sessions")).status).toBe(404);
  expect((await laptop.request("/auth/update-session", {})).status).toBe(404);

  const tokens = sqlite.query("SELECT token FROM session").all() as { token: string }[];
  const readable = [...phone.readable, ...laptop.readable].join("\n");
  expect(tokens).toHaveLength(2);
  for (const { token } of tokens) {
    expect(readable).not.toContain(token);
    expect(await socketStatus("/ws/client", { authorization: `Bearer ${token}` })).toBe(401);
    expect(await socketStatus("/ws/anchor", { authorization: `Bearer ${token}` })).toBe(401);
  }
  for (const cookie of [...phone.setCookies, ...laptop.setCookies]) {
    expect(cookie).toMatch(/; HttpOnly/i);
    expect(cookie).toMatch(/; Secure/i);
  }
});

test("connecting a Mac takes a fresh passkey check, used once and only by the session that made it", async () => {
  const { sqlite, fetchOrbit, post, passkey, phone } = await setup();
  const { data: code } = await post("/auth/device/code", { client_id: "zane-anchor" });
  await phone.request(`/auth/device?user_code=${code.user_code}`);
  const approve = () => phone.request("/auth/device/approve", { userCode: code.user_code });
  expect((await approve()).status).toBe(403);

  // Someone else's passkey, and the same user's other session, don't count.
  const stranger = createPasskey();
  await createBrowser(fetchOrbit).register(stranger, "stranger");
  expect((await phone.confirm(stranger)).status).toBe(401);
  const laptop = createBrowser(fetchOrbit);
  await laptop.signIn(passkey);
  expect((await laptop.confirm(passkey)).status).toBe(200);
  expect((await approve()).status).toBe(403);

  expect((await phone.confirm(passkey)).status).toBe(200);
  sqlite.run("UPDATE verification SET expiresAt = ? WHERE identifier LIKE 'confirmed:%'", [new Date(Date.now() - 1).toISOString()]);
  expect((await approve()).status).toBe(403);

  await phone.confirm(passkey);
  expect((await approve()).status).toBe(200);
  expect((await phone.register(createPasskey())).status).toBe(403);
});

test("a Mac's token opens only Anchor's socket and can be revoked on its own", async () => {
  const { sqlite, dropped, fetchOrbit, post, socketStatus, phone, connectMac } = await setup();
  const studio = await connectMac("Studio");
  const laptop = await connectMac("Laptop");
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  expect(await socketStatus("/ws/anchor", bearer(studio))).toBe(426);
  expect(await socketStatus("/ws/client", bearer(studio))).toBe(401);
  const response = await fetchOrbit(new Request(`${ORIGIN}/auth/mac/list`, { headers: bearer(studio) }));
  expect(response.status).toBe(401);
  expect(JSON.stringify(sqlite.query("SELECT * FROM mac").all())).not.toContain(studio);
  expect(sqlite.query("SELECT id FROM session").all()).toHaveLength(1);

  const { data: macs } = await phone.request("/auth/mac/list");
  const { id } = macs.find((mac: { name: string }) => mac.name === "Studio");
  expect((await phone.request("/auth/mac/revoke", { id })).status).toBe(200);
  expect(dropped).toEqual([id]);
  expect(await socketStatus("/ws/anchor", bearer(studio))).toBe(401);
  expect(await socketStatus("/ws/anchor", bearer(laptop))).toBe(426);

  // A new account approves the Mac. Both credentials work until Keychain saves the new one.
  const passkeyForNewAccount = createPasskey();
  await phone.request("/auth/sign-out", {});
  expect((await phone.register(passkeyForNewAccount, "second")).status).toBe(200);
  const renewed = await connectMac("Laptop", passkeyForNewAccount);
  expect(await socketStatus("/ws/anchor", bearer(laptop))).toBe(426);
  expect((await post("/auth/mac/logout", {}, bearer(laptop))).status).toBe(200);
  expect(await socketStatus("/ws/anchor", bearer(laptop))).toBe(401);
  expect(await socketStatus("/ws/anchor", bearer(renewed))).toBe(426);
  sqlite.run("UPDATE mac SET expiresAt = ?", [new Date(Date.now() - 1).toISOString()]);
  expect(await socketStatus("/ws/anchor", bearer(renewed))).toBe(401);
});

test("passkeys need confirming to add or remove, and the last one stays", async () => {
  const { passkey, phone } = await setup();
  const list = async () => (await phone.request("/auth/passkey/list-user-passkeys")).data as { id: string }[];
  const [first] = await list();

  await phone.confirm(passkey);
  expect((await phone.request("/auth/passkey/remove", { id: first.id })).status).toBe(400);

  const spare = createPasskey();
  expect((await phone.register(spare)).status).toBe(403);
  await phone.confirm(passkey);
  expect((await phone.register(spare)).status).toBe(200);
  expect(await list()).toHaveLength(2);

  expect((await phone.request("/auth/passkey/remove", { id: first.id })).status).toBe(403);
  await phone.confirm(spare);
  expect((await phone.request("/auth/passkey/remove", { id: first.id })).status).toBe(200);
  expect(await list()).toHaveLength(1);
  expect((await phone.confirm(passkey)).status).toBe(401);
});

test("revoking a browser or signing out ends its session, sockets and push, and no one else's", async () => {
  const { sqlite, dropped, fetchOrbit, passkey, phone } = await setup();
  const laptop = createBrowser(fetchOrbit);
  await laptop.signIn(passkey);
  const stranger = createBrowser(fetchOrbit);
  await stranger.register(createPasskey(), "stranger");
  const sessions = (await phone.request("/auth/session/list")).data as { id: string; current: boolean }[];
  const other = sessions.find(({ current }) => !current)!;
  const own = sessions.find(({ current }) => current)!;
  for (const { id } of sessions) {
    sqlite.run("INSERT INTO push_subscription VALUES (?, ?, 'key', 'auth')", [`https://push.test/${id}`, id]);
  }
  const subscribed = () => (sqlite.query("SELECT sessionId FROM push_subscription").all() as { sessionId: string }[]).map((row) => row.sessionId);

  await stranger.request("/auth/session/revoke", { id: other.id });
  expect((await laptop.request("/auth/get-session")).data.user.name).toBe("zain");

  await phone.request("/auth/session/revoke", { id: other.id });
  expect((await laptop.request("/auth/get-session")).data).toBeNull();
  expect(dropped).toContain(other.id);
  expect(subscribed()).toEqual([own.id]);

  await phone.request("/auth/sign-out", {});
  expect(dropped).toContain(own.id);
  expect(subscribed()).toEqual([]);
});

test("the migration retires Macs' old web sessions, keeps browsers signed in and can run again", async () => {
  const { sqlite, phone } = await setup();
  sqlite.run("INSERT INTO session SELECT 'old-mac', expiresAt, 'old-token', createdAt, updatedAt, ipAddress, 'Bun/1.3.0', userId FROM session");
  sqlite.exec("CREATE TABLE push_subscriptions (endpoint TEXT)");
  sqlite.exec(MIGRATION);
  sqlite.exec(MIGRATION);
  expect(sqlite.query("SELECT id FROM session WHERE id = 'old-mac'").get()).toBeNull();
  expect((await phone.request("/auth/get-session")).data.user.name).toBe("zain");
});
