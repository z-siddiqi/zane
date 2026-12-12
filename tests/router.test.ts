import { describe, expect, test } from "bun:test";
import { answerClient } from "../services/anchor/src/rpc/router";

describe("phone requests", () => {
  test("Codex's own methods can't be reached", async () => {
    for (const method of ["thread/start", "turn/start", "command/exec", "config/batchWrite", "fs/writeFile", "constructor", "__proto__"]) {
      expect(await answerClient({ id: 1, method })).toEqual({ id: 1, error: { code: -32601, message: `${method} isn't a Zane method` } });
    }
  });

  test("replies and notifications from a phone get no answer", async () => {
    expect(await answerClient({ method: "zane.tasks.list" })).toBeNull();
    expect(await answerClient({ id: 7, result: { decision: "accept" } })).toEqual({ id: 7, error: { code: -32601, message: "That isn't a Zane method" } });
  });

  test("a failing method says why", async () => {
    expect(await answerClient({ id: 2, method: "zane.images.save", params: {} })).toEqual({ id: 2, error: { code: -1, message: "dataBase64 is required" } });
  });
});
