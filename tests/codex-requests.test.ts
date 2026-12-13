import { expect, test } from "bun:test";

import { CodexRequests } from "../services/anchor/src/codex-requests";

test("a new handshake never replays failed or expired turns", async () => {
  const requests = new CodexRequests(10);
  const queued = requests.send("turn/start", {}, null);
  requests.disconnect();
  await expect(queued).rejects.toThrow("Lost the connection");

  const broken = { send() { throw new Error("closed"); } };
  await expect(requests.send("turn/start", {}, broken)).rejects.toThrow("closed");
  await expect(requests.send("turn/start", {}, null)).rejects.toThrow("timed out");

  const sent: unknown[] = [];
  requests.flush({ send: (data) => sent.push(data) });
  expect(sent).toHaveLength(0);
});

test("a full queue rejects extra work and delivers the accepted request once", async () => {
  const requests = new CodexRequests(1000, 1);
  const sent: { id: string; method: string }[] = [];
  const socket = { send: (data: unknown) => sent.push(JSON.parse(String(data))) };
  const first = requests.send("first", {}, null);
  await expect(requests.send("extra", {}, null)).rejects.toThrow("full");
  requests.flush(socket);
  requests.flush(socket);
  expect(sent.map((call) => call.method)).toEqual(["first"]);
  requests.settle({ id: sent[0].id, result: 42 });
  expect(await first).toBe(42);
});
