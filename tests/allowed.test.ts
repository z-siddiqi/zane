import { describe, expect, test } from "bun:test";
import { allowedFromClient, refusal } from "../services/anchor/src/rpc/allowed";

describe("client allow-list", () => {
  test("lets the app's own calls through", () => {
    expect(allowedFromClient({ id: 1, method: "turn/start" })).toBe(true);
  });

  test("lets replies to Codex's requests through", () => {
    expect(allowedFromClient({ id: 7, result: { decision: "accept" } })).toBe(true);
  });

  test("refuses file and command access", () => {
    for (const method of ["fs/readFile", "fs/writeFile", "command/exec", "config/value/write"]) {
      expect(allowedFromClient({ id: 1, method })).toBe(false);
    }
    expect(refusal({ id: 3, method: "fs/readFile" })).toEqual({
      id: 3,
      error: { code: -32601, message: "fs/readFile isn't available from Zane" },
    });
    expect(refusal({ method: "fs/remove" })).toBeNull();
  });
});
