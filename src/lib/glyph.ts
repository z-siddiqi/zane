/** Number of colours in the glyph palette (`--glyph-0` … in tokens.css). None is amber or green, which mean waiting and running. */
const PALETTE_SIZE = 5;

/** Top and bottom rows: the left half and middle, mirrored to make the row. Feet with gaps read as teeth, so there are none. */
const EARS = ["...", "X..", ".X.", "XX.", "..X", ".XX", "XXX"];
const FEET = ["...", "..X", ".XX", "XXX"];

const CELLS = { ".": "empty", X: "body", E: "eye", B: "blush", M: "mouth" } as const;

export type Cell = (typeof CELLS)[keyof typeof CELLS];
export type Mood = "idle" | "working" | "waiting";

interface Glyph {
  /** Up to 25 cells, row by row, five to a row. */
  cells: Cell[];
  /** Index into the glyph palette. */
  colour: number;
  /** Seconds into the blink cycle, so faces don't blink together. */
  blink: number;
}

const mirror = (half: string) => half + half[1] + half[0];

/** A 5×5 face made from the name, so an agent looks the same on every device. */
export function glyph(name: string, mood: Mood = "idle"): Glyph {
  let seed = 7;
  for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) >>> 0;
  // Colour comes from the plain hash, so agents keep the colour the earlier glyph gave them.
  const colour = (seed >>> 15) % PALETTE_SIZE;
  // The shape comes from a better-mixed hash, so similar names get different faces.
  let bits = Math.imul(seed ^ (seed >>> 13), 0x5bd1e995) >>> 0;
  bits = (bits ^ (bits >>> 15)) >>> 0;

  const ears = EARS[bits % EARS.length];
  // Round shoulders only without corner ears, or the ears float.
  const shoulders = ears[0] === "." && (bits >>> 21) & 1 ? ".XXX." : "XXXXX";
  const cheeks = { idle: "BXXXB", working: "XXXXX", waiting: "BXMXB" }[mood];
  const face = [mirror(ears), shoulders, "XEXEX", cheeks, mirror(FEET[(bits >>> 3) % FEET.length])];

  return {
    cells: [...face.filter((row) => row !== ".....").join("")].map((c) => CELLS[c as keyof typeof CELLS]),
    colour,
    blink: ((bits >>> 24) % 50) / 10,
  };
}
