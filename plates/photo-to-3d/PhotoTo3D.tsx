'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useDevice } from '@/components/DeviceCard';
import Dropzone from '@/components/Dropzone';
import ModelGate, { type GateOption } from '@/components/ModelGate';
import ModelSwitch from '@/components/ModelSwitch';
import { Layer } from '@/components/PlateLayout';
import Timeline, { type TimelineStep } from '@/components/Timeline';
import { SAMPLES, fitImage, sampleUrl } from '@/lib/samples';
import { useModelWorker } from '@/lib/useModelWorker';
import { mean } from '@/lib/vec';
import { DEPTH_ID, depthVariantsFor, type DepthRequest, type DepthResponse, type DepthVariant } from './protocol';
import { sampleDepth } from './sampleDepth';

const Relief = dynamic(() => import('./Relief'), { ssr: false });

// ---------------------------------------------------------------- types

interface Photo {
  id: string;
  name: string;
  url: string;
}

type Estimated = Extract<DepthResponse, { type: 'estimated' }>;

interface DepthResult extends Estimated {
  /** Depth rescaled to 0..1 (1 = nearest) between the 1st and 99th percentile. */
  norm: Float32Array;
  rawLo: number;
  rawHi: number;
}

interface Pair {
  a: [number, number];
  b: [number, number];
}

interface Judgement {
  photoId: string;
  pair: Pair;
  human: 'a' | 'b';
  model: 'a' | 'b';
  /** |depth(a) - depth(b)| in normalised units: how decisive the model was. */
  gap: number;
}

const CONSENT_KEY = 'lab:depth:variant';
/** A pair the model separates by less than this is counted as "model unsure". */
const SURE_GAP = 0.1;

// ---------------------------------------------------------------- helpers

function normalise(raw: Float32Array): { norm: Float32Array; lo: number; hi: number } {
  const sorted = Float32Array.from(raw).sort();
  const lo = sorted[Math.floor(0.01 * (sorted.length - 1))];
  const hi = sorted[Math.floor(0.99 * (sorted.length - 1))];
  const span = hi - lo || 1;
  const norm = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) norm[i] = Math.min(1, Math.max(0, (raw[i] - lo) / span));
  return { norm, lo, hi };
}

/** Far = key ink, middle = explore yellow, near = paper (one hue, dark to light). */
function ramp(t: number): [number, number, number] {
  const stops: [number, number, number][] = [
    [22, 23, 29],
    [122, 97, 0],
    [255, 221, 0],
    [255, 251, 230],
  ];
  const x = Math.min(1, Math.max(0, t)) * 3;
  const i = Math.min(2, Math.floor(x));
  const f = x - i;
  const [a, b] = [stops[i], stops[i + 1]];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function randomPair(): Pair {
  for (;;) {
    const a: [number, number] = [0.08 + Math.random() * 0.84, 0.08 + Math.random() * 0.84];
    const b: [number, number] = [0.08 + Math.random() * 0.84, 0.08 + Math.random() * 0.84];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.22) return { a, b };
  }
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------- component

export default function PhotoTo3D() {
  const device = useDevice();
  const variants = useMemo(() => (device ? depthVariantsFor(device.webgpu, device.shaderF16) : []), [device]);
  const [choice, setChoice] = useState<DepthVariant['key'] | null>(null);
  const factory = useCallback(() => new Worker(new URL('./depth.worker.ts', import.meta.url), { type: 'module' }), []);
  const model = useModelWorker<DepthRequest, DepthResponse>(factory);
  const { request } = model;

  const [photos, setPhotos] = useState<Photo[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, DepthResult>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const [strength, setStrength] = useState(0.35);
  const [mode, setMode] = useState<'mesh' | 'points'>('mesh');
  const [cutEdges, setCutEdges] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);

  const [pair, setPair] = useState<Pair>(() => ({ a: [0.3, 0.6], b: [0.7, 0.3] }));
  const [judgements, setJudgements] = useState<Judgement[]>([]);

  const current = photos.find((p) => p.id === currentId) ?? null;
  const result = currentId ? results[currentId] : undefined;

  // ---- consent

  useEffect(() => {
    if (!device || !variants.length || choice) return;
    const saved = localStorage.getItem(CONSENT_KEY) as DepthVariant['key'] | null;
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

  // ---- estimation

  const select = useCallback(
    async (p: Photo) => {
      setCurrentId(p.id);
      setPair(randomPair());
      if (results[p.id]) return;
      setBusy('Estimating depth…');
      try {
        const r = await request<Estimated>({ type: 'estimate', url: new URL(p.url, location.href).href });
        const { norm, lo, hi } = normalise(r.depth);
        setResults((m) => ({ ...m, [p.id]: { ...r, norm, rawLo: lo, rawHi: hi } }));
      } finally {
        setBusy(null);
      }
    },
    [request, results],
  );

  const seeded = useRef(false);
  useEffect(() => {
    if (model.status !== 'ready' || seeded.current) return;
    seeded.current = true;
    const items = SAMPLES.map((s) => ({ id: `s-${s.file}`, name: s.name, url: sampleUrl(s) }));
    setPhotos(items);
    select(items[2] ?? items[0]);
  }, [model.status, select]);

  const addFiles = async (files: FileList) => {
    const picked = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 8);
    const fresh: Photo[] = [];
    for (const [i, f] of picked.entries()) {
      const { url } = await fitImage(f, 1024);
      fresh.push({ id: `u-${Date.now()}-${i}`, name: f.name.replace(/\.[^.]+$/, ''), url });
    }
    if (!fresh.length) return;
    setPhotos((ps) => [...ps, ...fresh]);
    select(fresh[0]);
  };

  // ---- exports

  const depthPng = () => {
    if (!result || !current) return;
    const [h, w] = result.depthSize;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const g = Math.round(result.norm[i] * 255);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    c.toBlob((b) => b && download(b, `${current.name}-depth.png`), 'image/png');
  };

  const pointCloud = async () => {
    if (!result || !current) return;
    const img = new Image();
    img.src = current.url;
    await img.decode();
    const cols = 256;
    const rows = Math.round(cols / (result.width / result.height));
    const c = document.createElement('canvas');
    c.width = cols;
    c.height = rows;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, cols, rows);
    const px = ctx.getImageData(0, 0, cols, rows).data;
    const [dh, dw] = result.depthSize;
    const aspect = result.width / result.height;
    const lines: string[] = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const u = i / (cols - 1);
        const v = j / (rows - 1);
        const z = sampleDepth(result.norm, dw, dh, u, v) * strength;
        const k = (j * cols + i) * 4;
        lines.push(`${((u - 0.5) * aspect).toFixed(4)} ${(0.5 - v).toFixed(4)} ${z.toFixed(4)} ${px[k]} ${px[k + 1]} ${px[k + 2]}`);
      }
    }
    const header = [
      'ply',
      'format ascii 1.0',
      `comment VisQuery Lab, ${DEPTH_ID}, relative depth (not metric)`,
      `element vertex ${lines.length}`,
      'property float x',
      'property float y',
      'property float z',
      'property uchar red',
      'property uchar green',
      'property uchar blue',
      'end_header',
    ];
    download(new Blob([[...header, ...lines].join('\n')], { type: 'text/plain' }), `${current.name}-points.ply`);
  };

  // ---- measure

  const judge = (human: 'a' | 'b') => {
    if (!result || !currentId) return;
    const [dh, dw] = result.depthSize;
    const da = sampleDepth(result.norm, dw, dh, pair.a[0], pair.a[1]);
    const db = sampleDepth(result.norm, dw, dh, pair.b[0], pair.b[1]);
    setJudgements((js) => [...js, { photoId: currentId, pair, human, model: da >= db ? 'a' : 'b', gap: Math.abs(da - db) }]);
    setPair(randomPair());
  };

  const agree = (js: Judgement[]) => (js.length ? mean(js.map((j) => (j.human === j.model ? 1 : 0))) : NaN);
  const sure = judgements.filter((j) => j.gap >= SURE_GAP);
  const unsure = judgements.filter((j) => j.gap < SURE_GAP);
  const fmt = (x: number) => (Number.isNaN(x) ? 'n/a' : `${Math.round(x * 100)}%`);

  // ---------------------------------------------------------------- render

  const gateOptions: GateOption[] = variants.map((v) => ({
    key: v.key,
    title: v.key === 'light' ? 'Light' : 'Full precision',
    detail: `${v.dtype} · ${v.device === 'webgpu' ? 'GPU' : 'CPU'} · about ${v.sizeMB} MB`,
    note: v.key === 'light' ? 'Works on any device. A few seconds per photo on a CPU.' : 'Well under a second per photo on a desktop GPU.',
  }));

  return (
    <>
      <Layer id="play">
        {model.status === 'ready' && <ModelSwitch storageKey={CONSENT_KEY} current={choice} options={gateOptions} />}
        {model.status !== 'ready' ? (
          <ModelGate
            intro={
              <>
                <span className="label accent">This plate runs Depth Anything V2 on your device</span>
                <p style={{ marginTop: '0.4rem' }}>
                  A 25-million-parameter network that guesses how far away every pixel is, from one ordinary photo. It
                  downloads once from the Hugging Face CDN; the 3D view is drawn by your graphics card with WebGL.
                </p>
              </>
            }
            options={gateOptions}
            storageKey={CONSENT_KEY}
            choice={choice}
            onChoose={(k) => setChoice(k as DepthVariant['key'])}
            onStart={start}
            status={model.status}
            progress={model.progress}
            error={model.error}
            checking={!device}
          />
        ) : (
          <div style={{ display: 'grid', gap: '0.9rem' }}>
            <div className="seg-strip" role="listbox" aria-label="Photos">
              {photos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={p.id === currentId}
                  className="seg-thumb"
                  style={{ backgroundImage: `url(${p.url})` }}
                  onClick={() => select(p)}
                  disabled={!!busy}
                  title={p.name}
                />
              ))}
            </div>

            <div className="d3-grid">
              <div className="d3-view">
                {current && result ? (
                  <Relief
                    photoUrl={current.url}
                    depth={result.norm}
                    depthW={result.depthSize[1]}
                    depthH={result.depthSize[0]}
                    aspect={result.width / result.height}
                    strength={strength}
                    mode={mode}
                    cutEdges={cutEdges}
                    autoRotate={autoRotate}
                  />
                ) : (
                  <div className="es-empty">{busy ?? 'Pick a photo.'}</div>
                )}
              </div>
              <div style={{ display: 'grid', gap: '0.9rem', alignContent: 'start' }}>
                {result && <DepthMap result={result} />}
                <div className="panel" style={{ display: 'grid', gap: '0.7rem' }}>
                  <label className="label accent" htmlFor="strength">
                    Depth strength {Math.round(strength * 100)}%
                  </label>
                  <input id="strength" type="range" min={0} max={1} step={0.01} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
                  <div className="row">
                    <button type="button" className="chip" aria-pressed={mode === 'mesh'} onClick={() => setMode('mesh')}>
                      surface
                    </button>
                    <button type="button" className="chip" aria-pressed={mode === 'points'} onClick={() => setMode('points')}>
                      points
                    </button>
                    <button type="button" className="chip" aria-pressed={cutEdges} onClick={() => setCutEdges((v) => !v)}>
                      tear at edges
                    </button>
                    <button type="button" className="chip" aria-pressed={autoRotate} onClick={() => setAutoRotate((v) => !v)}>
                      spin
                    </button>
                  </div>
                  <span className="small muted">Drag to orbit, scroll or pinch to zoom. Swing round the side: the model never saw what is behind anything.</span>
                </div>
                <div className="row">
                  <button type="button" className="btn ghost" onClick={depthPng} disabled={!result}>
                    Depth map PNG
                  </button>
                  <button type="button" className="btn ghost" onClick={pointCloud} disabled={!result}>
                    Point cloud PLY
                  </button>
                </div>
                <Dropzone onFiles={addFiles} />
              </div>
            </div>
          </div>
        )}
      </Layer>

      <Layer id="inside">
        <div className="prose">
          <p>
            Depth Anything V2 is a vision transformer (DINOv2 small) with a DPT head. The photo is resized so each side
            is a multiple of 14 pixels, cut into 14 by 14 patches, and every patch becomes a token. The transformer lets
            every patch look at every other patch, then the DPT head stitches features from four depths of the network
            back into a full-resolution map.
          </p>
        </div>
        {result && (
          <div style={{ display: 'grid', gap: '1.2rem', marginTop: '1rem' }}>
            <div className="stats">
              <div className="stat">
                <b>
                  {result.inputSize[1]}×{result.inputSize[0]}
                </b>
                <span className="label">pixels the network saw</span>
              </div>
              <div className="stat">
                <b>{(result.inputSize[0] / 14) * (result.inputSize[1] / 14)}</b>
                <span className="label">
                  patch tokens ({result.inputSize[1] / 14}×{result.inputSize[0] / 14})
                </span>
              </div>
              <div className="stat">
                <b>{Math.round(result.ms)} ms</b>
                <span className="label">inference on your device</span>
              </div>
              <div className="stat">
                <b>
                  {result.rawLo.toFixed(1)} to {result.rawHi.toFixed(1)}
                </b>
                <span className="label">raw output, no unit</span>
              </div>
            </div>
            <div className="prose small">
              <span className="label accent">Relative, not metric</span>
              <p style={{ marginTop: '0.4rem' }}>
                The output is relative inverse depth: bigger means closer, but there is no unit and no fixed zero. The
                network cannot tell a doll&apos;s house from a real one, because the photos look the same. Any scale and
                shift of the map is an equally valid answer, which is why it was trained with a loss that ignores scale
                and shift, and why this page simply stretches the 1st to 99th percentile across the colour ramp.
              </p>
              <p>
                Turn on <i>tear at edges</i> to see where the surface is torn: wherever neighbouring pixels jump in depth.
                Those are object boundaries, and the gaps behind them are everything the camera could not see. Filling
                those gaps is the job of generative models, not depth estimators.
              </p>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Model: <span className="mono">{DEPTH_ID}</span>.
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
            Without a laser scanner there is no true depth to compare against, but people are good at one thing: saying
            which of two points is closer. The Depth in the Wild benchmark was built exactly this way. Answer a few
            pairs below; the plate checks whether the model agrees with you, and whether it agrees more often when its own
            depth gap is large.
          </p>
        </div>
        {result && current ? (
          <div className="d3-measure">
            <div className="pair-stage">
              <img src={current.url} alt="" />
              {(['a', 'b'] as const).map((k) => (
                <span key={k} className="pair-pin" style={{ left: `${pair[k][0] * 100}%`, top: `${pair[k][1] * 100}%` }}>
                  {k.toUpperCase()}
                </span>
              ))}
            </div>
            <div style={{ display: 'grid', gap: '1rem', alignContent: 'start' }}>
              <div className="row">
                <button type="button" className="btn" onClick={() => judge('a')}>
                  A is closer
                </button>
                <button type="button" className="btn" onClick={() => judge('b')}>
                  B is closer
                </button>
                <button type="button" className="btn ghost" onClick={() => setPair(randomPair())}>
                  Can&apos;t tell
                </button>
              </div>
              <div className="stats">
                <div className="stat">
                  <b>{fmt(agree(judgements))}</b>
                  <span className="label">agreement · {judgements.length} pairs</span>
                </div>
                <div className="stat">
                  <b>{fmt(agree(sure))}</b>
                  <span className="label">model sure · {sure.length}</span>
                </div>
                <div className="stat">
                  <b>{fmt(agree(unsure))}</b>
                  <span className="label">model unsure · {unsure.length}</span>
                </div>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                &ldquo;Sure&rdquo; means the model puts the two points at least {SURE_GAP * 100}% of the photo&apos;s
                depth range apart. If its depth gap carries real information, agreement should be higher there.
                Answer pairs on several photos: skies, interiors and reflections are where models and people part ways.
              </p>
            </div>
          </div>
        ) : (
          <p className="muted small">Load the model in Play to run the measurement.</p>
        )}
      </Layer>
    </>
  );
}

// ---------------------------------------------------------------- pieces

function DepthMap({ result }: { result: DepthResult }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [h, w] = result.depthSize;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const [r, g, b] = ramp(result.norm[i]);
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = g;
      img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [result, h, w]);
  return (
    <div className="panel" style={{ display: 'grid', gap: '0.5rem' }}>
      <span className="label accent">Depth map</span>
      <canvas ref={canvas} width={w} height={h} style={{ width: '100%', display: 'block', borderRadius: 2 }} />
      <div className="depth-key">
        <span className="label">far</span>
        <i />
        <span className="label">near</span>
      </div>
    </div>
  );
}

const LINEAGE: TimelineStep[] = [
  {
    year: '2016',
    title: 'Single-Image Depth Perception in the Wild',
    body: 'Chen et al. collect human judgements of which of two points is closer on internet photos, and train on them. The Measure layer above repeats their protocol.',
    href: 'https://arxiv.org/abs/1604.03901',
  },
  {
    year: '2019',
    title: 'MiDaS: Towards Robust Monocular Depth Estimation',
    body: 'Ranftl et al. mix many depth datasets with incompatible units using a loss that ignores scale and shift. Relative depth from any photo becomes practical.',
    href: 'https://arxiv.org/abs/1907.01341',
  },
  {
    year: '2021',
    title: 'DPT: Vision Transformers for Dense Prediction',
    body: 'Ranftl et al. replace the convolutional backbone with a vision transformer and reassemble its tokens into a dense map. The head on this page is still DPT.',
    href: 'https://arxiv.org/abs/2103.13413',
  },
  {
    year: '2023',
    title: 'ControlNet: Adding Conditional Control to Text-to-Image Diffusion Models',
    body: 'Zhang et al. let a depth map steer image generation. Depth stops being an end product and becomes the scaffold for AI renders.',
    href: 'https://arxiv.org/abs/2302.05543',
  },
  {
    year: '2023',
    title: 'Marigold: Repurposing Diffusion-Based Image Generators for Monocular Depth Estimation',
    body: 'Ke et al. fine-tune Stable Diffusion to output depth instead of pictures: generative priors give remarkably sharp detail.',
    href: 'https://arxiv.org/abs/2312.02145',
  },
  {
    year: '2024',
    title: 'Depth Anything',
    body: 'Yang et al. pseudo-label 62 million unlabelled images with a teacher model and train a student on them: data scale beats architecture.',
    href: 'https://arxiv.org/abs/2401.10891',
  },
  {
    year: '2024',
    title: 'Depth Anything V2',
    body: 'Yang et al. train the teacher only on precise synthetic renders, then distil through real pseudo-labelled photos. Finer edges, fewer artefacts. The model on this page is its small variant.',
    href: 'https://arxiv.org/abs/2406.09414',
  },
  {
    year: '2024',
    title: 'Depth Pro',
    body: 'Bochkovskii et al. predict metric depth, in metres, with no camera information, in a fraction of a second.',
    href: 'https://arxiv.org/abs/2410.02073',
  },
  {
    year: '2026',
    title: 'Field note: from 3D model to AI render',
    body: 'In architecture the pipeline often runs backwards: a Blender or SketchUp massing model provides exact depth, and a depth-conditioned diffusion model paints the photoreal render while keeping the geometry and camera.',
    mine: true,
  },
];
