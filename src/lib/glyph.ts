/** Number of colours in the glyph palette (`--glyph-0` … in tokens.css). None is amber or green, which mean waiting and running. */
const PALETTE_SIZE = 5;

interface Glyph {
  /** Up to 25 cells, row by row, five to a row; true is filled. */
  cells: boolean[];
  /** Index into the glyph palette. */
  colour: number;
}

/** A 5×5 face, mirrored around the middle column, so a repo looks the same on every device. */
export function glyph(name: string): Glyph {
  let h = 7;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  const five = [0, 1, 2, 3, 4];
  const rows = five.map((row) => five.map((col) => ((h >> (row * 3 + Math.min(col, 4 - col))) & 1) === 1));
  // Without empty rows at the top or bottom, the tile can centre the face.
  while (rows[0]?.includes(true) === false) rows.shift();
  while (rows.at(-1)?.includes(true) === false) rows.pop();
  return { cells: rows.flat(), colour: (h >>> 15) % PALETTE_SIZE };
}
