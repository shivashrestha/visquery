'use client';

// A tool's picture: the photo on the left, the pass a model would make of it on the right, split
// by a wipe line, as in a compositor's viewer. Drawn on canvases from the sample photo (or the
// visitor's own picture), so the page ships no extra image bytes. CSS moves the wipe (--wipe) on
// hover; see `.pass-art` in globals.css.

import { useEffect, useRef } from 'react';
import { computePass, loadImage, sample, type PassKind } from '@/lib/passes';

interface Props {
  src: string;
  pass: PassKind;
  focus?: [number, number];
  /** Accessible description of the picture; empty for decorative use. */
  alt: string;
  className?: string;
}

// Passes are pure functions of (image, kind, size): keep the results for the session so the
// grid can re-flow (filters, picture changes) without recomputing.
const cache = new Map<string, ImageData>();
const MAX_SIDE = 420;

function idle(fn: () => void) {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 400 });
  else setTimeout(fn, 16);
}

export default function PassArt({ src, pass, focus = [0.5, 0.5], alt, className }: Props) {
  const photoRef = useRef<HTMLCanvasElement>(null);
  const passRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const photo = photoRef.current!;
    const passCanvas = passRef.current!;
    let cancelled = false;
    let img: HTMLImageElement | null = null;
    let lastW = 0;

    const draw = () => {
      if (!img || cancelled) return;
      const cw = photo.clientWidth;
      const ch = photo.clientHeight;
      if (!cw || !ch || Math.abs(cw - lastW) < 2) return;
      lastW = cw;
      const scale = Math.min(1, MAX_SIDE / Math.max(cw, ch));
      const w = Math.max(8, Math.round(cw * scale));
      const h = Math.max(8, Math.round(ch * scale));
      const base = sample(img, w, h, focus);
      photo.width = passCanvas.width = w;
      photo.height = passCanvas.height = h;
      photo.getContext('2d')!.putImageData(base, 0, 0);
      idle(() => {
        if (cancelled) return;
        const key = `${src}|${pass}|${w}x${h}|${focus.join(',')}`;
        let out = cache.get(key);
        if (!out) {
          out = computePass(pass, base);
          cache.set(key, out);
        }
        passCanvas.getContext('2d')!.putImageData(out, 0, 0);
        passCanvas.dataset.ready = '';
      });
    };

    const ro = new ResizeObserver(() => draw());
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || img) return;
        io.disconnect();
        loadImage(src)
          .then((loaded) => {
            if (cancelled) return;
            img = loaded;
            draw();
            ro.observe(photo);
          })
          .catch(() => {
            /* the frame stays empty; the tile still reads from its text */
          });
      },
      { rootMargin: '300px' },
    );
    io.observe(photo);
    return () => {
      cancelled = true;
      io.disconnect();
      ro.disconnect();
    };
    // focus is a tuple literal; compare by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, pass, focus[0], focus[1]]);

  return (
    <div className={`pass-art ${className ?? ''}`} role="img" aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
      <canvas ref={photoRef} className="pa-layer pa-photo" />
      <canvas ref={passRef} className="pa-layer pa-pass" />
      <i className="pa-wipe" aria-hidden="true" />
    </div>
  );
}
