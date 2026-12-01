'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDevice } from '@/components/DeviceCard';
import Dropzone from '@/components/Dropzone';
import ModelGate, { type GateOption } from '@/components/ModelGate';
import ModelSwitch from '@/components/ModelSwitch';
import { Layer } from '@/components/PlateLayout';
import Timeline, { type TimelineStep } from '@/components/Timeline';
import { SAMPLES, fitImage, sampleUrl } from '@/lib/samples';
import { useModelWorker } from '@/lib/useModelWorker';
import { dot, mean, normalize, type Vec } from '@/lib/vec';
import { CLIP_ID, SAM_ID, segVariantsFor, type Box, type SegRequest, type SegResponse, type SegVariant } from './protocol';

// ---------------------------------------------------------------- types

interface Patch {
  box: Box;
  vec: Vec;
}

interface GalleryItem {
  id: string;
  name: string;
  url: string;
  width: number;
  height: number;
  /** patches[0] is the whole image; the rest are overlapping windows. */
  patches?: Patch[];
  failed?: boolean;
}

interface Point {
  x: number;
  y: number;
  /** 1 = part of the object, 0 = not part of it. */
  label: 1 | 0;
}

type Encoded = Extract<SegResponse, { type: 'encoded' }> & { imageId: string };
type Decoded = Extract<SegResponse, { type: 'decoded' }>;
type Embedded = Extract<SegResponse, { type: 'embedded' }>;

interface Hit {
  item: GalleryItem;
  best: Patch;
  bestScore: number;
  wholeScore: number;
}

const CONSENT_KEY = 'lab:seg:variant';
const JITTER_RUNS = 8;
const JITTER_FRACTION = 0.02;

// ---------------------------------------------------------------- helpers

function imageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => rej(new Error('Image failed to load'));
    img.src = url;
  });
}

/** Whole image plus a 3 x 3 grid of half-size windows at quarter strides. */
function patchBoxes(w: number, h: number): Box[] {
  const boxes: Box[] = [[0, 0, w, h]];
  const bw = w / 2;
  const bh = h / 2;
  for (const fy of [0, 0.25, 0.5]) for (const fx of [0, 0.25, 0.5]) boxes.push([fx * w, fy * h, fx * w + bw, fy * h + bh]);
  return boxes;
}

function maskIoU(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) inter++;
    if (a[i] || b[i]) union++;
  }
  return union ? inter / union : 1;
}

function maskBox(mask: Uint8Array, w: number, h: number): Box | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[row + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
}

function argmax(xs: number[]): number {
  let b = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i] > xs[b]) b = i;
  return b;
}

function pearson(xs: number[], ys: number[]): number {
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN;
}

/** CSS that shows only `box` of an image inside a fixed-size tile. */
function cropStyle(url: string, box: Box, w: number, h: number): React.CSSProperties {
  const bw = box[2] - box[0];
  const bh = box[3] - box[1];
  return {
    backgroundImage: `url(${url})`,
    backgroundSize: `${(w / bw) * 100}% ${(h / bh) * 100}%`,
    backgroundPosition: `${w > bw ? (box[0] / (w - bw)) * 100 : 0}% ${h > bh ? (box[1] / (h - bh)) * 100 : 0}%`,
  };
}

// ---------------------------------------------------------------- component

export default function SegmentAndSearch() {
  const device = useDevice();
  const variants = useMemo(() => (device ? segVariantsFor(device.webgpu, device.shaderF16) : []), [device]);
  const [choice, setChoice] = useState<SegVariant['key'] | null>(null);
  const factory = useCallback(
    () => new Worker(new URL('./segment.worker.ts', import.meta.url), { type: 'module' }),
    [],
  );
  const model = useModelWorker<SegRequest, SegResponse>(factory);
  const { request } = model;

  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [enc, setEnc] = useState<Encoded | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [dec, setDec] = useState<Decoded | null>(null);
  const [chosen, setChosen] = useState(0);
  const [mode, setMode] = useState<1 | 0>(1);
  const [busy, setBusy] = useState<string | null>(null);

  const [query, setQuery] = useState<{ url: string; ms: number } | null>(null);
  const [hits, setHits] = useState<Hit[]>([]);
  const [stability, setStability] = useState<{ predicted: number; measured: number }[]>([]);
  const [lastStability, setLastStability] = useState<{ mean: number; runs: number[] } | null>(null);

  const current = gallery.find((g) => g.id === currentId) ?? null;
  const mask = dec?.masks[chosen] ?? null;

  // ---- consent

  useEffect(() => {
    if (!device || !variants.length || choice) return;
    const saved = localStorage.getItem(CONSENT_KEY) as SegVariant['key'] | null;
    const fallback = device.tier === 'A' && variants.length > 1 ? 'full' : 'light';
    setChoice(variants.some((v) => v.key === saved) ? saved : fallback);
  }, [device, variants, choice]);

  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !choice || model.status !== 'idle') return;
    if (localStorage.getItem(CONSENT_KEY) === choice) {
      autoStarted.current = true;
      model.load({ type: 'load', variant: variants.find((v) => v.key === choice)! });
    }
  }, [choice, model, variants]);

  const start = () => {
    const v = variants.find((x) => x.key === choice);
    if (!v) return;
    localStorage.setItem(CONSENT_KEY, v.key);
    model.load({ type: 'load', variant: v });
  };

  // ---- model calls

  const select = useCallback(
    async (item: GalleryItem) => {
      setCurrentId(item.id);
      setPoints([]);
      setDec(null);
      setHits([]);
      setQuery(null);
      setLastStability(null);
      setBusy('Encoding image…');
      try {
        const r = await request<Encoded>({ type: 'encode', imageId: item.id, url: new URL(item.url, location.href).href });
        setEnc({ ...r, imageId: item.id });
      } finally {
        setBusy(null);
      }
    },
    [request],
  );

  const index = useCallback(
    async (items: GalleryItem[]) => {
      for (const it of items) {
        try {
          const boxes = patchBoxes(it.width, it.height);
          const r = await request<Embedded>({ type: 'embed', url: new URL(it.url, location.href).href, boxes });
          const patches = r.vectors.map((v, i) => ({ box: boxes[i], vec: normalize(v) }));
          setGallery((g) => g.map((x) => (x.id === it.id ? { ...x, patches } : x)));
        } catch {
          setGallery((g) => g.map((x) => (x.id === it.id ? { ...x, failed: true } : x)));
        }
      }
    },
    [request],
  );

  const seeded = useRef(false);
  useEffect(() => {
    if (model.status !== 'ready' || seeded.current) return;
    seeded.current = true;
    (async () => {
      const items = await Promise.all(
        SAMPLES.map(async (s) => ({ id: `s-${s.file}`, name: s.name, url: sampleUrl(s), ...(await imageSize(sampleUrl(s))) })),
      );
      setGallery(items);
      await select(items[0]);
      await index(items);
    })();
  }, [model.status, select, index]);

  const addFiles = async (files: FileList) => {
    const picked = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 12);
    const fresh: GalleryItem[] = [];
    for (const [i, f] of picked.entries()) {
      const { url, width, height } = await fitImage(f, 1024);
      fresh.push({ id: `u-${Date.now()}-${i}`, name: f.name.replace(/\.[^.]+$/, ''), url, width, height });
    }
    if (!fresh.length) return;
    setGallery((g) => [...g, ...fresh]);
    await select(fresh[0]);
    await index(fresh);
  };

  const runDecode = useCallback(
    (pts: Point[]) =>
      request<Decoded>({
        type: 'decode',
        imageId: currentId!,
        points: pts.map((p) => [p.x, p.y] as [number, number]),
        labels: pts.map((p) => p.label),
      }),
    [request, currentId],
  );

  const prompt = async (pts: Point[]) => {
    setPoints(pts);
    setHits([]);
    setQuery(null);
    setLastStability(null);
    if (!pts.length) {
      setDec(null);
      return;
    }
    const r = await runDecode(pts);
    setDec(r);
    setChosen(argmax(r.iou));
  };

  const onStageClick = (e: React.MouseEvent<HTMLCanvasElement>, label: 1 | 0) => {
    if (!enc || enc.imageId !== currentId || busy) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * enc.width;
    const y = ((e.clientY - rect.top) / rect.height) * enc.height;
    prompt([...points, { x, y, label }]);
  };

  const findSimilar = async () => {
    if (!current || !mask || !dec) return;
    const box = maskBox(mask, dec.width, dec.height);
    if (!box) return;
    setBusy('Searching…');
    try {
      const url = await maskedCrop(current.url, mask, dec.width, dec.height, box);
      const r = await request<Embedded>({ type: 'embed', url, boxes: [] });
      const q = normalize(r.vectors[0]);
      setQuery({ url, ms: r.ms });
      const results: Hit[] = gallery
        .filter((g) => g.id !== current.id && g.patches)
        .map((g) => {
          const scored = g.patches!.map((p) => ({ p, s: dot(q, p.vec) }));
          const best = scored.reduce((a, b) => (b.s > a.s ? b : a));
          return { item: g, best: best.p, bestScore: best.s, wholeScore: scored[0].s };
        })
        .sort((a, b) => b.bestScore - a.bestScore);
      setHits(results);
    } finally {
      setBusy(null);
    }
  };

  const measureStability = async () => {
    if (!dec || !mask || !points.length || !enc) return;
    setBusy('Measuring stability…');
    try {
      const amp = JITTER_FRACTION * Math.max(enc.width, enc.height);
      const ious: number[] = [];
      for (let k = 0; k < JITTER_RUNS; k++) {
        const jittered = points.map((p) => ({
          ...p,
          x: Math.min(enc.width - 1, Math.max(0, p.x + (Math.random() * 2 - 1) * amp)),
          y: Math.min(enc.height - 1, Math.max(0, p.y + (Math.random() * 2 - 1) * amp)),
        }));
        const r = await runDecode(jittered);
        ious.push(maskIoU(mask, r.masks[chosen]));
      }
      const measured = mean(ious);
      setLastStability({ mean: measured, runs: ious });
      setStability((s) => [...s, { predicted: dec.iou[chosen], measured }].slice(-40));
    } finally {
      setBusy(null);
    }
  };

  const indexedCount = gallery.filter((g) => g.patches).length;

  // ---------------------------------------------------------------- render

  const gateOptions: GateOption[] = variants.map((v) => ({
    key: v.key,
    title: v.key === 'light' ? 'Light' : 'Full precision',
    detail: `${v.key === 'light' ? 'int8' : v.clip} · ${v.device === 'webgpu' ? 'GPU' : 'CPU'} · about ${v.sizeMB} MB`,
    note:
      v.key === 'light'
        ? 'Works on any device. Encoding each photo takes a few seconds on a CPU.'
        : 'Encodes a photo in well under a second on a desktop GPU.',
  }));

  return (
    <>
      <Layer id="play">
        {model.status === 'ready' && <ModelSwitch storageKey={CONSENT_KEY} current={choice} options={gateOptions} />}
        {model.status !== 'ready' ? (
          <ModelGate
            intro={
              <>
                <span className="label accent">This plate runs SlimSAM and CLIP on your device</span>
                <p style={{ marginTop: '0.4rem' }}>
                  Two models: one cuts out whatever you click, the other searches for it in other photos. Both download
                  once from the Hugging Face CDN and stay cached. If you opened Plate 01 with the same variant, CLIP is
                  already on your device.
                </p>
              </>
            }
            options={gateOptions}
            storageKey={CONSENT_KEY}
            choice={choice}
            onChoose={(k) => setChoice(k as SegVariant['key'])}
            onStart={start}
            status={model.status}
            progress={model.progress}
            error={model.error}
            checking={!device}
          />
        ) : (
          <div className="seg-grid">
            <div style={{ display: 'grid', gap: '0.7rem' }}>
              <div className="seg-strip" role="listbox" aria-label="Photos">
                {gallery.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    role="option"
                    aria-selected={g.id === currentId}
                    className="seg-thumb"
                    style={{ backgroundImage: `url(${g.url})` }}
                    onClick={() => select(g)}
                    disabled={!!busy}
                    title={g.name}
                  >
                    {!g.patches && !g.failed && <i className="seg-dot" aria-label="indexing" />}
                  </button>
                ))}
              </div>

              <div className="seg-stage">
                {current && enc?.imageId === current.id ? (
                  <Stage
                    url={current.url}
                    width={enc.width}
                    height={enc.height}
                    mask={mask}
                    points={points}
                    onClick={(e) => onStageClick(e, mode)}
                    onContext={(e) => {
                      e.preventDefault();
                      onStageClick(e, 0);
                    }}
                  />
                ) : (
                  <div className="es-empty">{busy ?? 'Pick a photo.'}</div>
                )}
              </div>

              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div className="row" role="radiogroup" aria-label="Click mode">
                  <button type="button" className="chip" aria-pressed={mode === 1} onClick={() => setMode(1)}>
                    + include
                  </button>
                  <button type="button" className="chip" aria-pressed={mode === 0} onClick={() => setMode(0)}>
                    − exclude
                  </button>
                  <button type="button" className="chip" onClick={() => prompt(points.slice(0, -1))} disabled={!points.length}>
                    undo
                  </button>
                  <button type="button" className="chip" onClick={() => prompt([])} disabled={!points.length}>
                    clear
                  </button>
                </div>
                <span className="label">{busy ?? (points.length ? `${points.length} point${points.length > 1 ? 's' : ''}` : 'Click the photo')}</span>
              </div>
            </div>

            <div style={{ display: 'grid', gap: '1rem', alignContent: 'start' }}>
              <div className="panel">
                <span className="label accent">How to use it</span>
                <p className="small" style={{ margin: '0.4rem 0 0' }}>
                  Click any part of the photo: a dome, a window, a balcony. Add more clicks to grow the selection, or
                  right-click (or switch to exclude) to remove a region. Then search the other photos for that component.
                </p>
              </div>

              {dec && (
                <div className="panel" style={{ display: 'grid', gap: '0.6rem' }}>
                  <span className="label accent">Three readings of your click</span>
                  <div className="cands">
                    {dec.masks.map((m, i) => (
                      <button
                        key={i}
                        type="button"
                        className="cand"
                        aria-pressed={i === chosen}
                        onClick={() => {
                          setChosen(i);
                          setHits([]);
                          setQuery(null);
                          setLastStability(null);
                        }}
                      >
                        <MaskThumb mask={m} width={dec.width} height={dec.height} />
                        <span className="mono small">IoU {dec.iou[i].toFixed(2)}</span>
                      </button>
                    ))}
                  </div>
                  <button type="button" className="btn" onClick={findSimilar} disabled={!!busy || !indexedCount}>
                    Find this component elsewhere
                  </button>
                  {!indexedCount && <span className="label">Indexing the other photos…</span>}
                </div>
              )}

              {query && (
                <div className="panel" style={{ display: 'grid', gap: '0.7rem' }}>
                  <div className="row">
                    {/* The masked crop that was actually sent to CLIP. */}
                    <img src={query.url} alt="Your selection, as CLIP sees it" className="seg-query" />
                    <span className="small muted" style={{ flex: 1 }}>
                      Your selection, cropped and greyed outside the mask: this is exactly what CLIP embedded.
                    </span>
                  </div>
                  <ol className="ranked">
                    {hits.slice(0, 5).map((h) => (
                      <li key={h.item.id}>
                        <span
                          className="seg-crop"
                          style={cropStyle(h.item.url, h.best.box, h.item.width, h.item.height)}
                          title={h.item.name}
                        />
                        <div>
                          <div className="small">{h.item.name}</div>
                          <div className="label">whole photo {h.wholeScore.toFixed(3)}</div>
                        </div>
                        <span className="mono small">{h.bestScore.toFixed(3)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <Dropzone onFiles={addFiles} />
              <p className="small muted" style={{ margin: 0 }}>
                {indexedCount} of {gallery.length} photos indexed for search.
              </p>
            </div>
          </div>
        )}
      </Layer>

      <Layer id="inside">
        <div className="prose">
          <p>
            SAM splits the work in two. A large image encoder turns the whole photo into a grid of feature vectors,
            once. A small prompt decoder then takes your clicks plus those cached features and draws a mask. Only the
            decoder runs when you click, which is why a model this capable responds instantly, even in a browser.
          </p>
        </div>
        {model.status === 'ready' && (
          <div style={{ display: 'grid', gap: '1.4rem', marginTop: '1.2rem' }}>
            <div className="stats">
              <div className="stat">
                <b>{enc ? `${Math.round(enc.ms)} ms` : 'n/a'}</b>
                <span className="label">encoder, once per photo</span>
              </div>
              <div className="stat">
                <b>{dec ? `${Math.round(dec.ms)} ms` : 'n/a'}</b>
                <span className="label">decoder, every click</span>
              </div>
              <div className="stat">
                <b>{enc && dec ? `${Math.max(1, Math.round(enc.ms / dec.ms))}×` : 'n/a'}</b>
                <span className="label">encoder cost per click</span>
              </div>
              <div className="stat">
                <b>{dec ? `${(dec.objectness * 100).toFixed(0)}%` : 'n/a'}</b>
                <span className="label">sure an object is there</span>
              </div>
            </div>

            {enc && current && enc.imageId === current.id && (
              <div className="seg-inside">
                <FeatureMap enc={enc} url={current.url} />
                <div className="prose small">
                  <span className="label accent">What the encoder computed</span>
                  <p style={{ marginTop: '0.4rem' }}>
                    The encoder turns the photo into a {enc.featureSize[0]} by {enc.featureSize[1]} grid of
                    256-number vectors. Here each vector is squeezed to three numbers (its top principal components)
                    and shown as a colour, so cells the encoder considers the same kind of stuff share a colour. Notice
                    how the colours already trace windows, roofs and sky: the masks are half-drawn before you click.
                  </p>
                  <p>
                    One click is ambiguous: a click on a window could mean the pane, the window, or the whole facade.
                    So SAM always answers with three masks and a predicted IoU for each, its own guess at how good
                    that mask is. Measure, below, tests whether those guesses deserve trust.
                  </p>
                  <p>
                    For search, each photo is cut into its whole frame plus nine overlapping windows, and CLIP embeds
                    every piece. Your selection is matched against all of them, so a balcony can be found inside a
                    photo of a whole street. Compare the two scores in the results: the best window almost always beats
                    the whole photo.
                  </p>
                </div>
              </div>
            )}
            <p className="small muted" style={{ margin: 0 }}>
              Models: <span className="mono">{SAM_ID}</span> and <span className="mono">{CLIP_ID}</span>.
            </p>
          </div>
        )}
      </Layer>

      <Layer id="lineage">
        <Timeline steps={LINEAGE} />
      </Layer>

      <Layer id="measure">
        <div className="prose">
          <p>
            Does SAM know when it is guessing? For the current mask, the plate nudges your clicks by up to{' '}
            {JITTER_FRACTION * 100}% of the image size, {JITTER_RUNS} times, and measures how much the mask changes
            (mean IoU with the original). A stable mask barely moves. Then it plots that measured stability against the
            IoU SAM predicted for itself. If the model&apos;s confidence were well calibrated, the points would follow the
            diagonal.
          </p>
        </div>
        {model.status === 'ready' && (
          <div style={{ display: 'grid', gap: '1.2rem', marginTop: '1rem' }}>
            <div className="row">
              <button type="button" className="btn" onClick={measureStability} disabled={!dec || !!busy}>
                Measure this mask
              </button>
              <span className="small muted">
                {dec ? 'Try it on easy and hard objects: a whole dome, then a thin railing.' : 'Click something in Play first.'}
              </span>
            </div>
            <div className="stats">
              <div className="stat">
                <b>{dec ? dec.iou[chosen].toFixed(2) : 'n/a'}</b>
                <span className="label">IoU SAM predicted</span>
              </div>
              <div className="stat">
                <b>{lastStability ? lastStability.mean.toFixed(2) : 'n/a'}</b>
                <span className="label">stability measured</span>
              </div>
              <div className="stat">
                <b>{stability.length}</b>
                <span className="label">masks measured</span>
              </div>
              <div className="stat">
                <b>
                  {stability.length >= 3
                    ? pearson(
                        stability.map((s) => s.predicted),
                        stability.map((s) => s.measured),
                      ).toFixed(2)
                    : 'n/a'}
                </b>
                <span className="label">correlation (3 or more)</span>
              </div>
            </div>
            {lastStability && (
              <div>
                <span className="label accent">The {JITTER_RUNS} nudged clicks, last run</span>
                <div className="runs">
                  {lastStability.runs.map((v, i) => (
                    <div key={i} className="run" title={`IoU ${v.toFixed(2)}`}>
                      <i style={{ height: `${Math.max(2, v * 100)}%` }} className={v < 0.5 ? 'flip' : undefined} />
                    </div>
                  ))}
                </div>
                <p className="small muted" style={{ margin: '0.4rem 0 0' }}>
                  Each bar is one nudged click: full height means the same mask came back, a stub means the click
                  landed on a different object. SAM&apos;s own score cannot see this: it judges the mask it drew, not how
                  close the click was to a boundary.
                </p>
              </div>
            )}
            <Scatter points={stability} />
          </div>
        )}
        {model.status !== 'ready' && <p className="muted small">Load the models in Play to run the measurement.</p>}
      </Layer>
    </>
  );
}

// ---------------------------------------------------------------- pieces

async function maskedCrop(url: string, mask: Uint8Array, w: number, h: number, box: Box): Promise<string> {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = url;
  });
  // Pad the box a little so CLIP sees the edge of the component.
  const pad = 0.06 * Math.max(box[2] - box[0], box[3] - box[1]);
  const x0 = Math.max(0, Math.floor(box[0] - pad));
  const y0 = Math.max(0, Math.floor(box[1] - pad));
  const x1 = Math.min(w, Math.ceil(box[2] + pad));
  const y1 = Math.min(h, Math.ceil(box[3] + pad));
  const cw = x1 - x0;
  const ch = y1 - y0;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, x0, y0, cw, ch, 0, 0, cw, ch);
  const data = ctx.getImageData(0, 0, cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (!mask[(y + y0) * w + (x + x0)]) {
        const i = (y * cw + x) * 4;
        data.data[i] = data.data[i + 1] = data.data[i + 2] = 128;
      }
    }
  }
  ctx.putImageData(data, 0, 0);
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/png'));
  return URL.createObjectURL(blob);
}

function Stage(props: {
  url: string;
  width: number;
  height: number;
  mask: Uint8Array | null;
  points: Point[];
  onClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onContext: (e: React.MouseEvent<HTMLCanvasElement>) => void;
}) {
  const { url, width, height, mask, points, onClick, onContext } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = url;
  }, [url]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, width, height);
    if (mask && mask.length === width * height) {
      const overlay = ctx.getImageData(0, 0, width, height);
      const d = overlay.data;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const o = i * 4;
          if (mask[i]) {
            const edge =
              x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
              !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width];
            if (edge) {
              d[o] = 255;
              d[o + 1] = 255;
              d[o + 2] = 255;
            } else {
              d[o] = d[o] * 0.5 + 91 * 0.5;
              d[o + 1] = d[o + 1] * 0.5 + 87 * 0.5;
              d[o + 2] = d[o + 2] * 0.5 + 255 * 0.5;
            }
          } else {
            d[o] *= 0.55;
            d[o + 1] *= 0.55;
            d[o + 2] *= 0.55;
          }
        }
      }
      ctx.putImageData(overlay, 0, 0);
    }
    const r = Math.max(5, Math.round(Math.max(width, height) / 90));
    for (const p of points) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = p.label ? '#5b57ff' : '#000000';
      ctx.fill();
      ctx.lineWidth = Math.max(2, r / 3);
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      if (!p.label) {
        ctx.beginPath();
        ctx.moveTo(p.x - r / 2, p.y);
        ctx.lineTo(p.x + r / 2, p.y);
        ctx.stroke();
      }
    }
  }, [img, mask, points, width, height]);

  return (
    <canvas
      ref={canvas}
      width={width}
      height={height}
      className="seg-canvas"
      onClick={onClick}
      onContextMenu={onContext}
      aria-label="Photo: click to segment"
    />
  );
}

function MaskThumb({ mask, width, height }: { mask: Uint8Array; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tw = 96;
  const th = Math.max(1, Math.round((height / width) * tw));
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(tw, th);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const on = mask[Math.floor((y / th) * height) * width + Math.floor((x / tw) * width)];
        const o = (y * tw + x) * 4;
        img.data[o] = on ? 180 : 226;
        img.data[o + 1] = on ? 83 : 232;
        img.data[o + 2] = on ? 9 : 240;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [mask, width, height, th]);
  return <canvas ref={canvas} width={tw} height={th} style={{ width: '100%', display: 'block', borderRadius: 2 }} />;
}

function FeatureMap({ enc, url }: { enc: Encoded; url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [gh, gw] = enc.featureSize;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(enc.features), gw, gh), 0, 0);
  }, [enc, gh, gw]);
  // The encoder input is the photo resized into the top-left of a padded square;
  // scale the grid so only the part covering the photo is visible.
  const sx = enc.pixels[1] / enc.reshaped[1];
  const sy = enc.pixels[0] / enc.reshaped[0];
  return (
    <div className="feat-pair">
      <img src={url} alt="" className="feat-cell" style={{ aspectRatio: `${enc.width} / ${enc.height}` }} />
      <div className="feat-cell" style={{ aspectRatio: `${enc.width} / ${enc.height}` }}>
        <canvas ref={canvas} width={gw} height={gh} style={{ width: `${sx * 100}%`, height: `${sy * 100}%` }} />
      </div>
    </div>
  );
}

function Scatter({ points }: { points: { predicted: number; measured: number }[] }) {
  const W = 360;
  const H = 260;
  const pad = 36;
  const lo = 0.5;
  const sx = (v: number) => pad + ((Math.max(lo, v) - lo) / (1 - lo)) * (W - pad * 1.5);
  const sy = (v: number) => H - pad - ((Math.max(lo, v) - lo) / (1 - lo)) * (H - pad * 1.5);
  return (
    <div className="panel" style={{ maxWidth: 460 }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }} role="img" aria-label="Predicted IoU against measured stability">
        <line x1={sx(lo)} y1={sy(lo)} x2={sx(1)} y2={sy(1)} stroke="var(--line-strong)" strokeDasharray="4 4" />
        <line x1={sx(lo)} y1={sy(lo)} x2={sx(1)} y2={sy(lo)} stroke="var(--ink-muted)" />
        <line x1={sx(lo)} y1={sy(lo)} x2={sx(lo)} y2={sy(1)} stroke="var(--ink-muted)" />
        {[0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <text x={sx(t)} y={sy(lo) + 16} textAnchor="middle" className="axis-tick">
              {t.toFixed(2)}
            </text>
            <text x={sx(lo) - 6} y={sy(t) + 4} textAnchor="end" className="axis-tick">
              {t.toFixed(2)}
            </text>
          </g>
        ))}
        <text x={(sx(lo) + sx(1)) / 2} y={H - 4} textAnchor="middle" className="axis-tick">
          IoU SAM predicted
        </text>
        <text x={12} y={(sy(lo) + sy(1)) / 2} textAnchor="middle" className="axis-tick" transform={`rotate(-90 12 ${(sy(lo) + sy(1)) / 2})`}>
          stability measured
        </text>
        {points.map((p, i) => (
          <circle key={i} cx={sx(p.predicted)} cy={sy(p.measured)} r={4.5} fill="var(--accent)" fillOpacity={0.8} />
        ))}
      </svg>
      {!points.length && <p className="small muted" style={{ margin: '0.4rem 0 0' }}>No masks measured yet.</p>}
    </div>
  );
}

const LINEAGE: TimelineStep[] = [
  {
    year: '2017',
    title: 'Mask R-CNN',
    body: 'He et al. add a mask branch to an object detector. Segmentation is now practical, but only for the classes a model was trained on.',
    href: 'https://arxiv.org/abs/1703.06870',
  },
  {
    year: '2023',
    title: 'Segment Anything (SAM)',
    body: 'Kirillov et al. train on 1.1 billion masks and make segmentation promptable: points or boxes in, masks out, for any object. The encoder and decoder split is born here.',
    href: 'https://arxiv.org/abs/2304.02643',
  },
  {
    year: '2023',
    title: 'Fast Segment Anything (FastSAM)',
    body: 'Zhao et al. reach SAM-like masks with a YOLO-style instance segmenter, about 50 times faster, at some cost in quality.',
    href: 'https://arxiv.org/abs/2306.12156',
  },
  {
    year: '2023',
    title: 'MobileSAM and SlimSAM',
    body: 'Distillation (MobileSAM) and pruning (SlimSAM) shrink the heavy image encoder enough for phones and browsers, keeping the original decoder. The segmenter on this page is SlimSAM: SAM ViT-B pruned to about 1% of its parameters.',
    href: 'https://arxiv.org/abs/2312.05284',
  },
  {
    year: '2024',
    title: 'SAM 2: Segment Anything in Images and Videos',
    body: 'Ravi et al. add a streaming memory so masks follow objects through video, with a hierarchical encoder that is faster on still images too.',
    href: 'https://arxiv.org/abs/2408.00714',
  },
  {
    year: '2025',
    title: 'SAM 3',
    body: 'Meta adds concept prompts: type a short noun phrase and every matching instance is segmented, closing the loop between segmentation and language.',
  },
  {
    year: '2026',
    title: 'Field note: component search for architecture',
    body: 'VisQuery v1 indexed photos at the component level: FastSAM proposed up to 12 segments per image, segments under 2% of the frame were dropped, CLIP filtered out sky, trees, people and cars, and the rest went into a FAISS index of canopies, facades and domes.',
    mine: true,
  },
];
