'use client';

// A plate's picture, drawn live as a two-ink halftone: the key ink (black) on a 45 degree
// screen carries the shadows, the verb's process ink on a 15 degree screen carries the
// midtones. Same recipe as scripts/build_assets.py, but drawn on canvases at the device's
// pixel density, so the dots stay crisp and the page ships no extra image bytes.
//
// The two inks are separate canvases stacked like plates on a press: CSS can knock them out
// of register (on hover) and back.

import { useEffect, useRef } from 'react';
import type { PlateArt } from '@/lib/plates';

const CELL = 6.5; // CSS pixels between dots

interface Props {
  art: PlateArt;
  /** Draw this image instead of the plate's sample (for example the visitor's own picture). */
  src?: string;
  /** Accessible description of the picture. */
  alt: string;
  className?: string;
}

export default function Halftone({ art, alt, className, src }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const keyRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const keyCanvas = keyRef.current!;
    let cancelled = false;
    let img: HTMLImageElement | null = null;
    // Focus only applies to the plate's own sample; any other image is centred.
    const focus: [number, number] = src ? [0.5, 0.45] : art.focus;
    let lastW = 0;

    const draw = () => {
      if (!img || cancelled) return;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h || Math.abs(w - lastW) < 2) return;
      lastW = w;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = keyCanvas.width = Math.round(w * dpr);
      canvas.height = keyCanvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext('2d')!;
      const kctx = keyCanvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      kctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Cover-crop the photo into a small luminance grid (two samples per dot is plenty).
      const sw = Math.ceil(w / (CELL / 2));
      const sh = Math.ceil(h / (CELL / 2));
      const probe = document.createElement('canvas');
      probe.width = sw;
      probe.height = sh;
      const pctx = probe.getContext('2d', { willReadFrequently: true })!;
      const scale = Math.max(sw / img.naturalWidth, sh / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      pctx.drawImage(img, (sw - dw) * focus[0], (sh - dh) * focus[1], dw, dh);
      const px = pctx.getImageData(0, 0, sw, sh).data;
      const lum = new Float32Array(sw * sh);
      let lo = 1;
      let hi = 0;
      for (let i = 0; i < lum.length; i++) {
        const v = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
        lum[i] = v;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      const span = Math.max(0.05, hi - lo);
      const at = (x: number, y: number) => {
        const i = Math.min(sh - 1, Math.max(0, Math.floor((y / h) * sh))) * sw + Math.min(sw - 1, Math.max(0, Math.floor((x / w) * sw)));
        return (lum[i] - lo) / span; // auto-contrast, 0 = darkest
      };

      const css = getComputedStyle(canvas);
      const dark = css.getPropertyValue('--theme').trim() === 'dark';
      const paper = css.getPropertyValue('--bg').trim();
      const key = css.getPropertyValue('--ink').trim();
      const verbInk = css.getPropertyValue(`--${art.verb === 'read' ? 'c' : art.verb === 'create' ? 'm' : 'y'}`).trim();

      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, w, h);
      kctx.clearRect(0, 0, w, h);
      // The key plate is blended over the verb plate in CSS (multiply on paper, add on screen).

      const screen = (c: CanvasRenderingContext2D, angleDeg: number, colour: string, amount: (l: number) => number) => {
        const ctx = c;
        const a = (angleDeg * Math.PI) / 180;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const n = Math.ceil(Math.hypot(w, h) / CELL / 2) + 1;
        ctx.fillStyle = colour;
        ctx.beginPath();
        for (let i = -n; i <= n; i++) {
          for (let j = -n; j <= n; j++) {
            const u = i * CELL;
            const v = j * CELL;
            const x = w / 2 + u * ca - v * sa;
            const y = h / 2 + u * sa + v * ca;
            if (x < -CELL || y < -CELL || x > w + CELL || y > h + CELL) continue;
            const d = amount(at(x, y));
            if (d < 0.03) continue;
            const r = CELL * Math.sqrt(Math.min(d, 1.2) / Math.PI);
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, Math.PI * 2);
          }
        }
        ctx.fill();
      };

      if (dark) {
        // Light on black: the verb ink lights the midtones, the key (pale ink) the highlights.
        screen(ctx, 15, verbInk, (l) => 0.85 * Math.pow(l, 0.9));
        screen(kctx, 45, key, (l) => 0.9 * Math.pow(Math.max(0, (l - 0.45) / 0.55), 1.3));
      } else {
        screen(ctx, 15, verbInk, (l) => 0.85 * Math.pow(1 - l, 0.9));
        screen(kctx, 45, key, (l) => 0.95 * Math.pow(Math.max(0, (0.6 - l) / 0.6), 1.3));
      }
    };

    const ro = new ResizeObserver(() => draw());
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || img) return;
        io.disconnect();
        img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          draw();
          ro.observe(canvas);
        };
        img.src = src ?? `/samples/${art.sample}`;
      },
      { rootMargin: '300px' },
    );
    io.observe(canvas);

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => {
      lastW = 0;
      draw();
    };
    media.addEventListener('change', onScheme);

    return () => {
      cancelled = true;
      io.disconnect();
      ro.disconnect();
      media.removeEventListener('change', onScheme);
    };
  }, [art, src]);

  return (
    <div className={`halftone ${className ?? ''}`} role="img" aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
      <canvas ref={ref} className="ht-plate ht-verb" />
      <canvas ref={keyRef} className="ht-plate ht-key" />
    </div>
  );
}
