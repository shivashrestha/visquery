'use client';

// Pro cut-out. The subject comes from BiRefNet lite 512 in the browser (WebGPU, or the CPU); the
// visitor corrects it with keep/remove brushes on a WebGL preview; the export is built at the
// photo's full size in the browser. Optionally, with the visitor's say-so, the photo and the mask
// go to the studio server, which snaps the edge to the full-resolution photo and removes the old
// background's colour from soft edges (image maths, no model), and sends the file back.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDevice } from '@/components/DeviceCard';
import Dropzone from '@/components/Dropzone';
import { UploadConsent } from '@/components/studio/StudioFrame';
import { SAMPLES, sampleUrl } from '@/lib/samples';
import { checkUpload, download, formatBytes, hasStudio, stem, studioFile, useUploadConsent } from '@/lib/studio';
import { useModelWorker } from '@/lib/useModelWorker';
import { Preview, type PreviewState } from './preview';
import { SUBJECT_MODEL, subjectPlan, type SubjectRequest, type SubjectResponse } from './protocol';

const EDIT_SIDE = 2048; // the editor works at most at this size; exports use the full photo
const UNDO_DEPTH = 15;
const MAX_EXPORT_PIXELS = 40_000_000; // larger photos are exported scaled to fit, and say so

type MaskMsg = Extract<SubjectResponse, { type: 'mask' }>;
type Bg = 'transparent' | 'white' | 'black' | 'custom';
type Format = 'png' | 'webp' | 'jpg';

interface Photo {
  file: File;
  name: string;
  full: ImageBitmap;
  edit: ImageBitmap;
  w: number; // editor size
  h: number;
}

const hexToRgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];

function toBlob(canvas: HTMLCanvasElement | OffscreenCanvas, type: string, quality?: number): Promise<Blob> {
  if (canvas instanceof OffscreenCanvas) return canvas.convertToBlob({ type, quality });
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the picture.'))), type, quality));
}

export default function CutoutStudio() {
  const device = useDevice();
  const plan = useMemo(() => (device ? subjectPlan(device.webgpu, device.shaderF16) : null), [device]);
  const factory = useCallback(() => new Worker(new URL('./subject.worker.ts', import.meta.url), { type: 'module' }), []);
  const worker = useModelWorker<SubjectRequest, SubjectResponse>(factory);

  const [photo, setPhoto] = useState<Photo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [segMs, setSegMs] = useState<number | null>(null);
  const [hasMask, setHasMask] = useState(false);

  const [tool, setTool] = useState<'keep' | 'remove'>('remove');
  const [size, setSize] = useState(48); // screen px
  const [soft, setSoft] = useState(0.5);
  const [view, setView] = useState<PreviewState['view']>('cutout');
  const [wipe, setWipe] = useState(0);
  const [bg, setBg] = useState<Bg>('transparent');
  const [custom, setCustom] = useState('#f2efe9');
  const [format, setFormat] = useState<Format>('png');
  const [edges, setEdges] = useState(true);
  const [decon, setDecon] = useState(true);
  const [refined, setRefined] = useState<{ url: string; blob: Blob; name: string; note: string | null } | null>(null);
  const [consent] = useUploadConsent('cut-out');
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<Preview | null>(null);
  const mask = useRef<Uint8Array | null>(null);
  const modelMask = useRef<Uint8Array | null>(null);
  const undo = useRef<Uint8Array[]>([]);
  const redo = useRef<Uint8Array[]>([]);
  const cursor = useRef<HTMLDivElement>(null);
  const stroke = useRef<{ x: number; y: number } | null>(null);

  const background: [number, number, number] | null =
    bg === 'transparent' ? null : bg === 'white' ? [255, 255, 255] : bg === 'black' ? [0, 0, 0] : hexToRgb(custom);
  const state = useRef<PreviewState>({ view, background, wipe, checker: [[255, 255, 255], [222, 222, 219]], tint: [255, 91, 20] });
  state.current = { ...state.current, view, background, wipe };

  const redraw = useCallback(() => preview.current?.draw(state.current), []);
  useEffect(redraw, [view, bg, custom, wipe, redraw]);
  useEffect(() => {
    const onResize = () => redraw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [redraw]);

  // ---- photo in ------------------------------------------------------------------------------

  const open = useCallback(async (file: File) => {
    const bad = checkUpload(file);
    if (bad) return setError(bad);
    setError(null);
    setRefined(null);
    setBusy('Opening the picture…');
    try {
      const full = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const s = Math.min(1, EDIT_SIDE / Math.max(full.width, full.height));
      const w = Math.max(1, Math.round(full.width * s));
      const h = Math.max(1, Math.round(full.height * s));
      const edit = s < 1 ? await createImageBitmap(full, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }) : full;
      setPhoto((old) => {
        if (old) {
          if (old.edit !== old.full) old.edit.close();
          old.full.close();
        }
        return { file, name: file.name, full, edit, w, h };
      });
      mask.current = new Uint8Array(w * h).fill(255);
      modelMask.current = null;
      undo.current = [];
      redo.current = [];
      setUndoCount(0);
      setRedoCount(0);
      setHasMask(false);
      setSegMs(null);
      setWipe(0);
    } catch {
      setError(`"${file.name}" could not be opened. Use a JPEG, PNG, WebP or AVIF.`);
    } finally {
      setBusy(null);
    }
  }, []);

  // Set up the GPU preview for each new photo.
  useEffect(() => {
    if (!photo || !canvas.current) return;
    try {
      preview.current?.dispose();
      const p = new Preview(canvas.current);
      p.setPhoto(photo.edit, photo.w, photo.h);
      p.setMask(mask.current!);
      preview.current = p;
      p.draw(state.current);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [photo]);
  useEffect(() => () => preview.current?.dispose(), []);

  // ---- subject ---------------------------------------------------------------------------------

  const findSubject = useCallback(async () => {
    if (!photo || worker.status !== 'ready') return;
    setBusy('Finding the subject…');
    setError(null);
    try {
      const bitmap = await createImageBitmap(photo.edit, {
        resizeWidth: SUBJECT_MODEL.side * 2,
        resizeHeight: SUBJECT_MODEL.side * 2,
        resizeQuality: 'high',
      });
      const res = await worker.request<MaskMsg>({ type: 'segment', bitmap });
      // Stretch the square model mask back over the photo, with smooth (bilinear) scaling.
      const small = new OffscreenCanvas(res.side, res.side);
      const sctx = small.getContext('2d')!;
      const img = sctx.createImageData(res.side, res.side);
      for (let i = 0; i < res.mask.length; i++) {
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = res.mask[i];
        img.data[i * 4 + 3] = 255;
      }
      sctx.putImageData(img, 0, 0);
      const big = new OffscreenCanvas(photo.w, photo.h);
      const bctx = big.getContext('2d')!;
      bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(small, 0, 0, photo.w, photo.h);
      const px = bctx.getImageData(0, 0, photo.w, photo.h).data;
      const m = new Uint8Array(photo.w * photo.h);
      for (let i = 0; i < m.length; i++) m[i] = px[i * 4];
      pushUndo();
      mask.current = m;
      modelMask.current = m.slice();
      preview.current?.setMask(m);
      redraw();
      setHasMask(true);
      setSegMs(res.ms);
      setRefined(null);
    } catch (e) {
      setError(`The model could not read this picture: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo, worker.status, worker.request, redraw]);

  // Run the model as soon as both the photo and the model are ready.
  const autoRan = useRef<Photo | null>(null);
  useEffect(() => {
    if (photo && worker.status === 'ready' && autoRan.current !== photo) {
      autoRan.current = photo;
      void findSubject();
    }
  }, [photo, worker.status, findSubject]);

  // ---- brush -----------------------------------------------------------------------------------

  function pushUndo() {
    if (!mask.current) return;
    undo.current.push(mask.current.slice());
    if (undo.current.length > UNDO_DEPTH) undo.current.shift();
    redo.current = [];
    setUndoCount(undo.current.length);
    setRedoCount(0);
  }

  const restore = (from: Uint8Array[], to: Uint8Array[]) => {
    const m = from.pop();
    if (!m || !mask.current) return;
    to.push(mask.current);
    mask.current = m;
    preview.current?.setMask(m);
    redraw();
    setUndoCount(undo.current.length);
    setRedoCount(redo.current.length);
    setRefined(null);
  };
  const doUndo = () => restore(undo.current, redo.current);
  const doRedo = () => restore(redo.current, undo.current);

  const toEditor = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * photo!.w,
      y: ((e.clientY - r.top) / r.height) * photo!.h,
      scale: photo!.w / r.width,
    };
  };

  /** One round dab: keep raises the mask towards 255, remove lowers it towards 0, never past. */
  const dab = (cx: number, cy: number, r: number, box: number[]) => {
    const m = mask.current!;
    const { w, h } = photo!;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(h - 1, Math.ceil(cy + r));
    const hard = 1 - soft;
    const inner = r * hard;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d > r) continue;
        const t = d <= inner ? 1 : 1 - (d - inner) / Math.max(1e-3, r - inner);
        const wgt = t * t * (3 - 2 * t);
        const i = y * w + x;
        if (tool === 'keep') m[i] = Math.max(m[i], Math.round(255 * wgt));
        else m[i] = Math.min(m[i], Math.round(255 * (1 - wgt)));
      }
    }
    box[0] = Math.min(box[0], x0);
    box[1] = Math.min(box[1], y0);
    box[2] = Math.max(box[2], x1);
    box[3] = Math.max(box[3], y1);
  };

  const paint = (from: { x: number; y: number }, to: { x: number; y: number }, r: number) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(1, r / 4)));
    for (let s = 1; s <= steps; s++) dab(from.x + ((to.x - from.x) * s) / steps, from.y + ((to.y - from.y) * s) / steps, r, box);
    if (box[0] > box[2]) return;
    const [x0, y0, x1, y1] = box;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const sub = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) sub.set(mask.current!.subarray((y0 + y) * photo!.w + x0, (y0 + y) * photo!.w + x0 + bw), y * bw);
    preview.current?.setMask(sub, x0, y0, bw, bh);
    redraw();
  };

  const moveCursor = (e: React.PointerEvent) => {
    const el = cursor.current;
    const r = canvas.current?.getBoundingClientRect();
    if (!el || !r) return;
    el.style.width = el.style.height = `${size}px`;
    el.style.transform = `translate(${e.clientX - r.left - size / 2}px, ${e.clientY - r.top - size / 2}px)`;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!photo || busy || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pushUndo();
    setRefined(null);
    const p = toEditor(e);
    stroke.current = p;
    paint(p, p, (size / 2) * p.scale);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    moveCursor(e);
    if (!stroke.current || !photo) return;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ev of events) {
      const p = toEditor(ev);
      paint(stroke.current, p, (size / 2) * p.scale);
      stroke.current = p;
    }
  };
  const onUp = () => {
    stroke.current = null;
  };

  // Keyboard: Ctrl/Cmd+Z undo, Shift for redo; [ and ] brush size; X swaps keep and remove.
  useEffect(() => {
    if (!photo) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if (e.key === '[') setSize((s) => Math.max(4, Math.round(s / 1.25)));
      else if (e.key === ']') setSize((s) => Math.min(300, Math.round(s * 1.25)));
      else if (e.key.toLowerCase() === 'x') setTool((t2) => (t2 === 'keep' ? 'remove' : 'keep'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo]);

  const resetToModel = () => {
    if (!modelMask.current) return;
    pushUndo();
    mask.current = modelMask.current.slice();
    preview.current?.setMask(mask.current);
    redraw();
    setRefined(null);
  };

  // ---- export ----------------------------------------------------------------------------------

  const effectiveFormat: Format = format === 'jpg' && !background ? 'png' : format;
  const exportScale = photo ? Math.min(1, Math.sqrt(MAX_EXPORT_PIXELS / (photo.full.width * photo.full.height)), 8192 / Math.max(photo.full.width, photo.full.height)) : 1;
  const exportW = photo ? Math.round(photo.full.width * exportScale) : 0;
  const exportH = photo ? Math.round(photo.full.height * exportScale) : 0;

  const maskCanvas = (grey: boolean) => {
    const { w, h } = photo!;
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    const m = mask.current!;
    for (let i = 0; i < m.length; i++) {
      if (grey) {
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = m[i];
        img.data[i * 4 + 3] = 255;
      } else img.data[i * 4 + 3] = m[i];
    }
    ctx.putImageData(img, 0, 0);
    return c;
  };

  const saveInBrowser = async () => {
    if (!photo || !mask.current) return;
    setBusy('Building the full-size file…');
    try {
      const out = new OffscreenCanvas(exportW, exportH);
      const ctx = out.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(photo.full, 0, 0, exportW, exportH);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(maskCanvas(false), 0, 0, exportW, exportH);
      let final: OffscreenCanvas = out;
      if (background) {
        final = new OffscreenCanvas(exportW, exportH);
        const fctx = final.getContext('2d')!;
        fctx.fillStyle = `rgb(${background.join(',')})`;
        fctx.fillRect(0, 0, exportW, exportH);
        fctx.drawImage(out, 0, 0);
      }
      const type = effectiveFormat === 'jpg' ? 'image/jpeg' : effectiveFormat === 'webp' ? 'image/webp' : 'image/png';
      const blob = await toBlob(final, type, effectiveFormat === 'png' ? undefined : 0.9);
      download(blob, `${stem(photo.name)}-cutout.${effectiveFormat}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const refineOnServer = async () => {
    if (!photo || !mask.current) return;
    setBusy('Refining on the studio server…');
    setError(null);
    try {
      const form = new FormData();
      form.append('file', photo.file, photo.file.name);
      form.append('mask', await toBlob(maskCanvas(true), 'image/png'), 'mask.png');
      form.append(
        'options',
        JSON.stringify({
          format: effectiveFormat,
          background: background ? `#${background.map((v) => v.toString(16).padStart(2, '0')).join('')}` : 'transparent',
          edges,
          decontaminate: decon,
        }),
      );
      const res = await studioFile('/cutout/refine', { method: 'POST', body: form }, 180_000);
      setRefined((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { ...res, url: URL.createObjectURL(res.blob) };
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  // ---- render ----------------------------------------------------------------------------------

  const loadPct = worker.progress.total ? Math.round((worker.progress.loaded / worker.progress.total) * 100) : 0;

  return (
    <div className="bench">
      <section className="bench-board" aria-label="Picture">
        {!photo ? (
          <div className="bench-empty">
            <Dropzone multiple={false} onFiles={(f) => f[0] && void open(f[0])} />
            <div className="row">
              <span className="small muted">Or try a sample:</span>
              <div className="chips">
                {SAMPLES.slice(0, 4).map((s) => (
                  <button
                    key={s.file}
                    type="button"
                    className="chip"
                    onClick={async () => {
                      const blob = await (await fetch(sampleUrl(s))).blob();
                      void open(new File([blob], s.file, { type: blob.type }));
                    }}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="stage" style={{ aspectRatio: `${photo.w} / ${photo.h}`, maxWidth: `calc(72vh * ${photo.w / photo.h})` }}>
              <canvas
                ref={canvas}
                className="stage-canvas"
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onPointerEnter={(e) => cursor.current && (cursor.current.style.opacity = '1') && moveCursor(e)}
                onPointerLeave={() => cursor.current && (cursor.current.style.opacity = '0')}
                aria-label={`${tool === 'keep' ? 'Keep' : 'Remove'} brush. Drag over the picture to paint.`}
              />
              <div ref={cursor} className="brush-cursor" data-tool={tool} aria-hidden="true" />
              {busy && (
                <div className="stage-busy" role="status">
                  <span className="plan-spinner" aria-hidden="true" />
                  {busy}
                </div>
              )}
            </div>
            <div className="stage-bar">
              <div className="toggle-group" role="group" aria-label="View">
                <button type="button" aria-pressed={view === 'cutout'} onClick={() => setView('cutout')}>
                  Cut-out
                </button>
                <button type="button" aria-pressed={view === 'mask'} onClick={() => setView('mask')}>
                  Mask
                </button>
              </div>
              <label className="stage-wipe">
                <span className="small">Before / after</span>
                <input type="range" min={0} max={1} step={0.005} value={wipe} onChange={(e) => setWipe(Number(e.target.value))} />
              </label>
              <span className="small muted tnum">
                {photo.full.width} × {photo.full.height}
                {segMs !== null && ` · subject in ${(segMs / 1000).toFixed(1)} s`}
              </span>
              <button type="button" className="link-btn small" onClick={() => setPhoto(null)}>
                Use another picture
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="bench-error" role="alert">
            {error}
          </p>
        )}
      </section>

      <aside className="inspector" aria-label="Settings">
        <section>
          <h2>Subject</h2>
          {worker.status === 'idle' && plan && (
            <>
              <p className="small muted">
                {SUBJECT_MODEL.name} finds the subject on your {plan.device === 'webgpu' ? 'graphics card' : 'processor'}. It downloads
                once ({plan.sizeMB} MB) and your picture never leaves this browser.
              </p>
              <button type="button" className="btn btn-sm" onClick={() => worker.load({ type: 'load', plan })}>
                Load the model ({plan.sizeMB} MB)
              </button>
            </>
          )}
          {!plan && <p className="small muted">Checking your device…</p>}
          {worker.status === 'loading' && (
            <>
              <p className="small">Downloading {SUBJECT_MODEL.name}… {loadPct}%</p>
              <div className="progress" aria-hidden="true">
                <i style={{ width: `${loadPct}%` }} />
              </div>
            </>
          )}
          {worker.status === 'error' && <p className="small bad">The model could not start: {worker.error}</p>}
          {worker.status === 'ready' && (
            <>
              <p className="small muted">
                {SUBJECT_MODEL.name} is ready
                {worker.loadMs !== null && ` (loaded in ${(worker.loadMs / 1000).toFixed(1)} s)`}.
              </p>
              <div className="row">
                <button type="button" className="btn btn-sm ghost" disabled={!photo || !!busy} onClick={() => void findSubject()}>
                  {hasMask ? 'Find the subject again' : 'Find the subject'}
                </button>
                {modelMask.current && (
                  <button type="button" className="link-btn small" onClick={resetToModel}>
                    Undo all brushing
                  </button>
                )}
              </div>
            </>
          )}
        </section>

        <section>
          <h2>Brush</h2>
          <div className="toggle-group wide" role="group" aria-label="Brush">
            <button type="button" aria-pressed={tool === 'keep'} onClick={() => setTool('keep')}>
              Keep
            </button>
            <button type="button" aria-pressed={tool === 'remove'} onClick={() => setTool('remove')}>
              Remove
            </button>
          </div>
          <label className="slider">
            <span>Size</span>
            <input type="range" min={4} max={300} value={size} onChange={(e) => setSize(Number(e.target.value))} />
            <output className="tnum">{size}</output>
          </label>
          <label className="slider">
            <span>Softness</span>
            <input type="range" min={0} max={1} step={0.05} value={soft} onChange={(e) => setSoft(Number(e.target.value))} />
            <output className="tnum">{Math.round(soft * 100)}%</output>
          </label>
          <div className="row">
            <button type="button" className="btn btn-sm ghost" disabled={!undoCount} onClick={doUndo}>
              Undo
            </button>
            <button type="button" className="btn btn-sm ghost" disabled={!redoCount} onClick={doRedo}>
              Redo
            </button>
          </div>
          <p className="small muted">
            <kbd>X</kbd> swaps keep and remove, <kbd>[</kbd> <kbd>]</kbd> change the size, <kbd>Ctrl</kbd> <kbd>Z</kbd> undoes.
          </p>
        </section>

        <section>
          <h2>Background</h2>
          <div className="swatch-row" role="group" aria-label="Background">
            {(['transparent', 'white', 'black'] as Bg[]).map((b) => (
              <button key={b} type="button" className="bg-swatch" data-bg={b} aria-pressed={bg === b} onClick={() => setBg(b)}>
                <span className="sr-only">{b}</span>
              </button>
            ))}
            <label className="bg-swatch bg-custom" aria-pressed={bg === 'custom'} style={{ background: custom }}>
              <span className="sr-only">Custom colour</span>
              <input
                type="color"
                value={custom}
                onChange={(e) => {
                  setCustom(e.target.value);
                  setBg('custom');
                }}
              />
            </label>
            <span className="small muted">{bg === 'custom' ? custom : bg}</span>
          </div>
          <label className="slider">
            <span>Format</span>
            <select className="field" value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              <option value="png">PNG (lossless)</option>
              <option value="webp">WebP (smaller)</option>
              <option value="jpg" disabled={!background}>
                JPEG (needs a background colour)
              </option>
            </select>
          </label>
        </section>

        <section>
          <h2>Export</h2>
          <button type="button" className="btn" disabled={!hasMask || !!busy} onClick={() => void saveInBrowser()}>
            Download {effectiveFormat.toUpperCase()}
          </button>
          <p className="small muted tnum">
            {photo ? `${exportW} × ${exportH}, made in your browser.` : 'Made in your browser at the photo’s full size.'}
            {exportScale < 1 && ' Very large photos are scaled down to 40 megapixels.'}
          </p>
        </section>

        {hasStudio && (
          <section>
            <h2>Refine on the server</h2>
            <p className="small muted">
              Snaps the edge to the full-resolution photo and removes the old background&rsquo;s colour from hair and soft edges.
              Image maths, no AI: the same photo and mask always give the same file.
            </p>
            <UploadConsent tool="cut-out" what="Your photo and the mask are sent so the edge can be worked out at full size." />
            {consent && (
              <>
                <label className="remember">
                  <input type="checkbox" checked={edges} onChange={(e) => setEdges(e.target.checked)} />
                  Snap the edge to the photo
                </label>
                <label className="remember">
                  <input type="checkbox" checked={decon} onChange={(e) => setDecon(e.target.checked)} />
                  Remove colour spill from soft edges
                </label>
                <button type="button" className="btn ghost" disabled={!hasMask || !!busy} onClick={() => void refineOnServer()}>
                  Refine and preview
                </button>
              </>
            )}
            {refined && (
              <figure className="refined">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={refined.url} alt="The refined cut-out" style={{ background: background ? `rgb(${background.join(',')})` : undefined }} />
                <figcaption className="row">
                  <button type="button" className="btn btn-sm" onClick={() => download(refined.blob, refined.name)}>
                    Download refined
                  </button>
                  <span className="small muted">
                    {formatBytes(refined.blob.size)}
                    {refined.note && ` · ${refined.note}`}
                  </span>
                </figcaption>
              </figure>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}
