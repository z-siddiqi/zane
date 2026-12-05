import { describe, expect, test } from "bun:test";
import { findTrigger, insertFile } from "../src/lib/composer";

describe("findTrigger", () => {
  test("finds a skill at the start", () => {
    expect(findTrigger("/rev", 4)).toEqual({ kind: "skill", query: "rev" });
    expect(findTrigger("/", 1)).toEqual({ kind: "skill", query: "" });
    expect(findTrigger("x /rev", 6)).toBeNull();
  });

  test("finds a file mention before the cursor", () => {
    expect(findTrigger("fix @src/ap", 11)).toEqual({ kind: "file", query: "src/ap" });
    expect(findTrigger("fix @src/ap now", 15)).toBeNull();
    expect(findTrigger("mail me@", 8)).toBeNull();
  });
});

describe("insertFile", () => {
  test("replaces the query with the path", () => {
    expect(insertFile("fix @ap please", 7, "src/app.ts")).toBe("fix @src/app.ts  please");
    expect(insertFile("no mention", 3, "x")).toBe("no mention");
  });
});
