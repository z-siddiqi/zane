import { describe, expect, test } from "bun:test";
import { glyph } from "../src/lib/glyph";

describe("glyph", () => {
  test("is stable for a name", () => {
    expect(glyph("forecast-api")).toEqual(glyph("forecast-api"));
  });

  test("is mirrored around the middle column", () => {
    const { cells } = glyph("web-client");
    for (let row = 0; row < 5; row++) {
      expect(cells[row * 5]).toBe(cells[row * 5 + 4]);
      expect(cells[row * 5 + 1]).toBe(cells[row * 5 + 3]);
    }
  });

  test("differs between names", () => {
    expect(glyph("infra").cells).not.toEqual(glyph("web-client").cells);
  });

  test("picks a palette colour", () => {
    for (const name of ["a", "zane", "forecast-api", ""]) {
      const { colour } = glyph(name);
      expect(colour).toBeGreaterThanOrEqual(0);
      expect(colour).toBeLessThan(6);
    }
  });
});
