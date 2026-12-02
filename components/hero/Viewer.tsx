'use client';

// The home-page viewer. One picture, split by a wipe: the photo on the left, a pass on the right
// (segments, edges, noise or relief; see lib/passes.ts). Drag anywhere on the picture, or use the
// arrow keys on the handle, to move the wipe. An info bar reads the pixel under the pointer from
// both sides, the way a compositor's viewer does.

import { animate, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { PASSES, computePass, getPass, loadImage, sample, type PassKind } from '@/lib/passes';

const MAX_SIDE = 760;

interface Props {
  src: string;
  name: string;
  pass: PassKind;
  onPass: (p: PassKind) => void;
  onError?: () => void;
}

interface Readout {
  x: number;
  y: number;
  rgb: [number, number, number];
  pass: [number, number, number];
}

export default function Viewer({ src, name, pass, onPass, onError }: Props) {
  const frameRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLCanvasElement>(null);
  const passRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<ImageData | null>(null);
  const passData = useRef<ImageData | null>(null);
  const cache = useRef(new Map<PassKind, ImageData>());
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [wipe, setWipe] = useState(100);
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<Readout | null>(null);
  const dragging = useRef(false);
  const introduced = useRef(false);
  const intro = useRef<{ stop: () => void } | null>(null);
  // Any touch of the wipe ends the entrance sweep, so it never fights the visitor.
  const takeOver = () => {
    intro.current?.stop();
    intro.current = null;
  };
  const reduce = useReducedMotion();

  // Load the photo once per source.
  useEffect(() => {
    let cancelled = false;
    cache.current.clear();
    baseRef.current = null;
    loadImage(src)
      .then((img) => {
        if (cancelled) return;
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        const s = Math.min(1, MAX_SIDE / Math.max(iw, ih));
        const w = Math.round(iw * s);
        const h = Math.round(ih * s);
        const base = sample(img, w, h);
        baseRef.current = base;
        const photo = photoRef.current!;
        photo.width = w;
        photo.height = h;
        photo.getContext('2d')!.putImageData(base, 0, 0);
        setSize({ w, h });
      })
      .catch(() => onError?.());
    return () => {
      cancelled = true;
    };
  }, [src, onError]);

  // Draw the chosen pass (cached per source).
  useEffect(() => {
    const base = baseRef.current;
    if (!base || !size) return;
    const canvas = passRef.current!;
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      let out = cache.current.get(pass);
      if (!out) {
        out = computePass(pass, base);
        cache.current.set(pass, out);
      }
      passData.current = out;
      canvas.width = size.w;
      canvas.height = size.h;
      canvas.getContext('2d')!.putImageData(out, 0, 0);
      setBusy(false);
    };
    if (cache.current.has(pass)) run();
    else {
      setBusy(true);
      // Let the "working" state paint before the (short) computation blocks the thread.
      const id = window.setTimeout(run, 30);
      return () => {
        cancelled = true;
        window.clearTimeout(id);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [pass, size]);

  // The page's one entrance: the wipe sweeps in from the right edge once the first pass is ready.
  useEffect(() => {
    if (!size || introduced.current) return;
    introduced.current = true;
    if (reduce) {
      setWipe(50);
      return;
    }
    intro.current = animate(100, 50, { duration: 1.4, delay: 0.35, ease: [0.65, 0, 0.35, 1], onUpdate: setWipe });
    return () => intro.current?.stop();
  }, [size, reduce]);

  const toFrame = (e: React.PointerEvent) => {
    const r = frameRef.current!.getBoundingClientRect();
    return { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height };
  };

  const sampleAt = (fx: number, fy: number) => {
    const base = baseRef.current;
    const p = passData.current;
    if (!base || !size || fx < 0 || fy < 0 || fx > 1 || fy > 1) return setRead(null);
    const x = Math.min(size.w - 1, Math.floor(fx * size.w));
    const y = Math.min(size.h - 1, Math.floor(fy * size.h));
    const i = (y * size.w + x) * 4;
    setRead({
      x,
      y,
      rgb: [base.data[i], base.data[i + 1], base.data[i + 2]],
      pass: p ? [p.data[i], p.data[i + 1], p.data[i + 2]] : [0, 0, 0],
    });
  };

  const info = getPass(pass);
  const hex = (c: [number, number, number]) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

  return (
    <div className="viewer">
      <div className="viewer-bar viewer-top">
        <p className="viewer-name">
          <b>{name}</b>
          {size && (
            <span className="mono tnum">
              {size.w} × {size.h}
            </span>
          )}
        </p>
        <div className="pass-tabs" role="tablist" aria-label="Pass shown on the right of the wipe">
          {PASSES.filter((p) => p.id !== 'photo').map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={pass === p.id}
              className="pass-tab"
              data-pass={p.id}
              onClick={() => onPass(p.id)}
            >
              <i aria-hidden="true" />
              {p.title}
            </button>
          ))}
        </div>
      </div>

      <div
        className="viewer-stage"
        onPointerDown={(e) => {
          if (!size) return;
          takeOver();
          dragging.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          const { fx } = toFrame(e);
          setWipe(Math.min(100, Math.max(0, fx * 100)));
        }}
        onPointerMove={(e) => {
          const { fx, fy } = toFrame(e);
          if (dragging.current) setWipe(Math.min(100, Math.max(0, fx * 100)));
          sampleAt(fx, fy);
        }}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        onPointerLeave={() => setRead(null)}
      >
        <div
          ref={frameRef}
          className={`viewer-frame ${busy ? 'is-busy' : ''}`}
          style={{ ['--ar' as string]: size ? size.w / size.h : 1.5, ['--wipe' as string]: `${wipe}%` }}
          data-pass={pass}
        >
          <canvas ref={photoRef} className="pa-layer pa-photo" role="img" aria-label={`${name}, photo`} />
          <canvas ref={passRef} className="pa-layer pa-pass" role="img" aria-label={`${name}, ${info.title.toLowerCase()} pass`} />
          <div
            className="viewer-handle"
            role="slider"
            tabIndex={0}
            aria-label="Wipe between photo and pass"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(wipe)}
            aria-valuetext={`${Math.round(100 - wipe)} percent of the ${info.title.toLowerCase()} pass showing`}
            onKeyDown={(e) => {
              takeOver();
              const step = e.shiftKey ? 20 : 5;
              if (e.key === 'ArrowLeft') setWipe((w) => Math.max(0, w - step));
              else if (e.key === 'ArrowRight') setWipe((w) => Math.min(100, w + step));
              else if (e.key === 'Home') setWipe(0);
              else if (e.key === 'End') setWipe(100);
              else return;
              e.preventDefault();
            }}
          >
            <span />
          </div>
          <span className="viewer-side viewer-side-l" aria-hidden="true">
            Photo
          </span>
          <span className="viewer-side viewer-side-r" aria-hidden="true">
            {info.title}
          </span>
        </div>
      </div>

      <div className="viewer-bar viewer-info" aria-live="off">
        {read ? (
          <p className="mono tnum">
            <span>
              x {read.x} y {read.y}
            </span>
            <span>
              <i style={{ background: hex(read.rgb) }} aria-hidden="true" />
              photo {hex(read.rgb)}
            </span>
            <span>
              <i style={{ background: hex(read.pass) }} aria-hidden="true" />
              {info.title.toLowerCase()} {hex(read.pass)}
            </span>
          </p>
        ) : (
          <p>{info.note} A quick preview drawn in your browser; the tools run real models.</p>
        )}
      </div>
    </div>
  );
}
