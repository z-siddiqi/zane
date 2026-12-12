/** Number of colours in the glyph palette (`--glyph-0` … in tokens.css). None is amber or green, which mean waiting and running. */
const PALETTE_SIZE = 5;

export interface Glyph {
  /** 25 cells, row by row; true is filled. */
  cells: boolean[];
  /** Index into the glyph palette. */
  colour: number;
}

/** A 5×5 face, mirrored around the middle column, so a repo looks the same on every device. */
export function glyph(name: string): Glyph {
  let h = 7;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  const cells: boolean[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const mirrored = col < 3 ? col : 4 - col;
      cells.push(((h >> (row * 3 + mirrored)) & 1) === 1);
    }
  }
  return { cells, colour: (h >>> 15) % PALETTE_SIZE };
}
