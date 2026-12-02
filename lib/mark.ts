// VisQuery's mark, as pixel art on an 8 x 8 grid, so it is exactly crisp at 16, 24, 32 and 48 px.
//
//   I I I . . o . b      I  the picture, solid ink
//   I I I . g . o .      .  the wipe: a one-pixel gap down the middle...
//   I I I . . g . o      K  ...and its knob, the one solid spot of accent colour
//   I I K K K . g .      b, g, o  the picture pulled apart: pixels in the three pass colours
//   I I K K K b . g      (blue = read, green = create, orange = explore), in a checkerboard
//   I I I . o . b .      so the right half also reads as transparency
//   I I I . . o . b
//   I I I . g . o .
//
// The one source for the header mark (components/Mark.tsx), the favicon and Apple icon
// (scripts/build-icon.mjs writes app/icon.svg and app/apple-icon.png) and the share images.
// Plain data, so Node can import it directly (node strips the types).

export const MARK_GRID = 8;

export type MarkKind = 'ink' | 'wipe' | 'read' | 'create' | 'explore';
export interface MarkCell {
  x: number;
  y: number;
  kind: MarkKind;
}

export const PASS_COLOURS = { read: '#5b57ff', create: '#00b140', explore: '#ff5b14' } as const;

const WIPE_X = 3;
const isKnob = (x: number, y: number) => x >= WIPE_X - 1 && x <= WIPE_X + 1 && (y === 3 || y === 4);
const PASSES: MarkKind[] = ['read', 'create', 'explore'];

function build(): MarkCell[] {
  const cells: MarkCell[] = [];
  for (let y = 0; y < MARK_GRID; y++)
    for (let x = 0; x < MARK_GRID; x++) {
      if (isKnob(x, y)) cells.push({ x, y, kind: 'wipe' });
      else if (x === WIPE_X) continue;
      else if (x < WIPE_X) cells.push({ x, y, kind: 'ink' });
      // the pulled-apart side: a checkerboard, so it also reads as transparency
      else if ((x + y) % 2 === 1) cells.push({ x, y, kind: PASSES[(y + (x - WIPE_X - 1) * 2) % 3] });
    }
  return cells;
}

export const MARK_CELLS: readonly MarkCell[] = build();

/** Merge horizontal runs of one kind into rects, so the SVG stays small. */
export function markRects(cells: readonly MarkCell[] = MARK_CELLS) {
  const rects: { x: number; y: number; w: number; kind: MarkKind }[] = [];
  const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const c of sorted) {
    const last = rects[rects.length - 1];
    if (last && last.y === c.y && last.kind === c.kind && last.x + last.w === c.x) last.w++;
    else rects.push({ x: c.x, y: c.y, w: 1, kind: c.kind });
  }
  return rects;
}
