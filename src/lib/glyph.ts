/** Number of colours in the glyph palette (`--glyph-0` … in tokens.css). None is amber or green, which mean waiting and running. */
const PALETTE_SIZE = 5;

/** Left half and middle of the top and bottom rows. Shapes that read as checkers are left out. */
const EARS = ["...", "X..", ".X.", "XX.", "..X", ".XX", "XXX"];
const FEET = ["...", "X..", ".X.", "..X", ".XX", "XXX"];

export type Cell = "empty" | "body" | "eye" | "mouth" | "blush";
export type Mood = "idle" | "working" | "waiting";

interface Glyph {
  /** Up to 25 cells, row by row, five to a row. */
  cells: Cell[];
  /** Index into the glyph palette. */
  colour: number;
  /** Seconds into the blink cycle, so faces don't blink together. */
  blink: number;
}

/** A 5×5 face made from the name, so an agent looks the same on every device. */
export function glyph(name: string, mood: Mood = "idle"): Glyph {
  let h = 7;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  // Colour comes from the plain hash, so agents keep the colour the earlier glyph gave them.
  const colour = (h >>> 15) % PALETTE_SIZE;
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;

  const edge = (half: string): Cell[] => [...half, half[1], half[0]].map((c) => (c === "X" ? "body" : "empty"));
  const band = (): Cell[] => Array(5).fill("body");
  const ears = EARS[h % EARS.length];
  const rows = [edge(ears), band(), band(), band(), edge(FEET[(h >>> 3) % FEET.length])];
  // Rounded shoulders, but only without corner ears, or the ears float.
  if (ears[0] === "." && (h >>> 21) & 1) rows[1][0] = rows[1][4] = "empty";
  rows[2][1] = rows[2][3] = "eye";
  if (mood !== "working") rows[3][0] = rows[3][4] = "blush";
  if (mood === "waiting") rows[3][2] = "mouth";

  while (rows[0].every((c) => c === "empty")) rows.shift();
  while (rows.at(-1)?.every((c) => c === "empty")) rows.pop();
  return { cells: rows.flat(), colour, blink: ((h >>> 24) % 50) / 10 };
}
