import { MARK_GRID, PASS_COLOURS, markRects } from '@/lib/mark';

// VisQuery's mark: the picture on the left, the same picture pulled apart into pixels of the three
// pass colours on the right, and the wipe between them, with its knob in the page's accent colour.
// Pixel art on an 8 x 8 grid (lib/mark.ts); keep it at multiples of 8 px so every cell is crisp.

const RECTS = markRects();

export default function Mark({ size = 24, title }: { size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${MARK_GRID} ${MARK_GRID}`}
      shapeRendering="crispEdges"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className="mark"
    >
      {RECTS.map(({ x, y, w, kind }) => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width={w}
          height={1}
          className={kind === 'wipe' ? 'mark-wipe' : undefined}
          fill={kind === 'ink' ? 'currentColor' : kind === 'wipe' ? 'var(--wipe-colour)' : PASS_COLOURS[kind]}
        />
      ))}
    </svg>
  );
}
