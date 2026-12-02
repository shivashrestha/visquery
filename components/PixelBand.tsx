'use client';

import { useEffect, useRef } from 'react';

// The footer's horizon: square 8 px pixels in the three pass colours (matte blue, key green, marker
// orange), ordered-dithered with an 8x8 Bayer matrix. Solid at the bottom edge, dissolving upward
// into the canvas; across the width the colours blend into each other by dithering, not by mixing,
// so every pixel is one of three flat colours. Drawn once per width, at device pixels, so each cell
// stays square and crisp. Purely decorative.

const CELL = 8;
const ROWS = 12;
const STOPS: [number, number, number][] = [
  [0x5b, 0x57, 0xff],
  [0x00, 0xb1, 0x40],
  [0xff, 0x5b, 0x14],
];

const BAYER = (() => {
  // the classic recursive construction: M(2n) from M(n)
  let m = [[0]];
  while (m.length < 8) {
    const n = m.length;
    const next = Array.from({ length: n * 2 }, () => new Array<number>(n * 2).fill(0));
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const v = m[y][x] * 4;
        next[y][x] = v;
        next[y][x + n] = v + 2;
        next[y + n][x] = v + 3;
        next[y + n][x + n] = v + 1;
      }
    m = next;
  }
  return m.map((row) => row.map((v) => (v + 0.5) / 64));
})();

export default function PixelBand() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let width = 0;

    const draw = () => {
      const w = canvas.clientWidth;
      if (!w || w === width) return;
      width = w;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cell = Math.round(CELL * dpr);
      const cols = Math.ceil((w * dpr) / cell);
      canvas.width = cols * cell;
      canvas.height = ROWS * cell;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (let row = 0; row < ROWS; row++) {
        // density: 1 at the bottom row, falling off faster near the top
        const up = (ROWS - 1 - row) / (ROWS - 1);
        const density = (1 - up) ** 1.6;
        for (let col = 0; col < cols; col++) {
          if (BAYER[row % 8][col % 8] >= density) continue;
          // which two colours this column sits between, and how far
          const t = (col / Math.max(1, cols - 1)) * (STOPS.length - 1);
          const i = Math.min(STOPS.length - 2, Math.floor(t));
          const f = t - i;
          // a second, shifted lookup picks between them, so colour and density dither independently
          const pick = BAYER[(row + 3) % 8][(col + 5) % 8] < f ? STOPS[i + 1] : STOPS[i];
          ctx.fillStyle = `rgb(${pick[0]} ${pick[1]} ${pick[2]})`;
          ctx.fillRect(col * cell, row * cell, cell, cell);
        }
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="pixel-band" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
