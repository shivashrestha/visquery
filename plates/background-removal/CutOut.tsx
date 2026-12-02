'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDevice } from '@/components/DeviceCard';
import Dropzone from '@/components/Dropzone';
import ModelGate, { type GateOption } from '@/components/ModelGate';
import ModelSwitch from '@/components/ModelSwitch';
import { Layer } from '@/components/PlateLayout';
import Timeline, { type TimelineStep } from '@/components/Timeline';
import { SAMPLES, fitImage, sampleUrl } from '@/lib/samples';
import { useModelWorker } from '@/lib/useModelWorker';
import {
  MATTE_MODELS,
  matteVariantsFor,
  type MatteModel,
  type MatteRequest,
  type MatteResponse,
  type MatteVariant,
} from './protocol';

// ---------------------------------------------------------------- types

interface Photo {
  id: string;
  name: string;
  url: string;
}

type Matte = Extract<MatteResponse, { type: 'cut' }>;
type Background = 'checker' | 'white' | 'black' | 'green' | 'blur';

interface Trial {
  photoId: string;
  /** Which model is shown on the left; the other is on the right. */
  left: MatteModel;
}

interface Vote extends Trial {
  choice: 'left' | 'right' | 'tie';
  /** Agreement between the two mattes, IoU at alpha > 0.5. */
  iou: number;
}

const CONSENT_KEY = 'lab:matte:variant';
const BACKGROUNDS: { key: Background; label: string }[] = [
  { key: 'checker', label: 'transparent' },
  { key: 'white', label: 'white' },
  { key: 'black', label: 'black' },
  { key: 'green', label: 'key green' },
  { key: 'blur', label: 'portrait blur' },
];
const SOFT_LO = 13; // alpha 0.05
const SOFT_HI = 242; // alpha 0.95

// ---------------------------------------------------------------- helpers

const key = (photoId: string, model: MatteModel) => `${photoId}:${model}`;

function useImage(url: string | undefined) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    setImg(null);
    if (!url) return;
    let alive = true;
    const i = new Image();
    i.onload = () => alive && setImg(i);
    i.src = url;
    return () => {
      alive = false;
    };
  }, [url]);
  return img;
}

/** The photo with the matte as its alpha channel. */
function cutout(img: HTMLImageElement, m: Matte): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = m.width;
  c.height = m.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, m.width, m.height);
  const px = ctx.getImageData(0, 0, m.width, m.height);
  for (let i = 0; i < m.alpha.length; i++) px.data[i * 4 + 3] = m.alpha[i];
  ctx.putImageData(px, 0, 0);
  return c;
}

function paintBackground(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number, bg: Background) {
  if (bg === 'checker') {
    const s = Math.max(8, Math.round(Math.max(w, h) / 48));
    for (let y = 0; y < h; y += s)
      for (let x = 0; x < w; x += s) {
        ctx.fillStyle = ((x / s + y / s) & 1) === 0 ? '#e2e3df' : '#ffffff';
        ctx.fillRect(x, y, s, s);
      }
  } else if (bg === 'blur') {
    ctx.filter = `blur(${Math.round(Math.max(w, h) / 70)}px)`;
    ctx.drawImage(img, 0, 0, w, h);
    ctx.filter = 'none';
  } else {
    ctx.fillStyle = bg === 'white' ? '#ffffff' : bg === 'black' ? '#000000' : '#00b140';
    ctx.fillRect(0, 0, w, h);
  }
}

function matteStats(alpha: Uint8Array) {
  let fg = 0;
  let bg = 0;
  for (const a of alpha) {
    if (a >= SOFT_HI) fg++;
    else if (a <= SOFT_LO) bg++;
  }
  const n = alpha.length;
  return { fg: fg / n, bg: bg / n, soft: (n - fg - bg) / n };
}

function iou(a: Uint8Array, b: Uint8Array) {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] > 127;
    const y = b[i] > 127;
    if (x && y) inter++;
    if (x || y) union++;
  }
  return union ? inter / union : 1;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

// ---------------------------------------------------------------- component

export default function CutOut() {
  const device = useDevice();
  const variants = useMemo(() => (device ? matteVariantsFor(device.webgpu, device.shaderF16) : []), [device]);
  const [choice, setChoice] = useState<MatteVariant['key'] | null>(null);
  // One worker per model: a GPU session and a CPU session in the same worker
  // interfere with each other in onnxruntime-web, so they are kept apart.
  const factory = useCallback(() => new Worker(new URL('./matte.worker.ts', import.meta.url), { type: 'module' }), []);
  const wModnet = useModelWorker<MatteRequest, MatteResponse>(factory);
  const wBiref = useModelWorker<MatteRequest, MatteResponse>(factory);
  const [loaded, setLoaded] = useState<MatteModel[]>([]);
  /** Set when the GPU refused BiRefNet. */
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [cutError, setCutError] = useState<string | null>(null);

  const workerFor = useCallback((m: MatteModel) => (m === 'modnet' ? wModnet : wBiref), [wModnet, wBiref]);
  const active = loaded.map(workerFor);
  const combinedStatus = !active.length
    ? 'idle'
    : active.some((w) => w.status === 'error')
      ? 'error'
      : active.every((w) => w.status === 'ready')
        ? 'ready'
        : 'loading';
  const [everReady, setEverReady] = useState(false);
  useEffect(() => {
    if (combinedStatus === 'ready') setEverReady(true);
  }, [combinedStatus]);
  const status = everReady ? 'ready' : combinedStatus;
  const progress = active.reduce((a, w) => ({ loaded: a.loaded + w.progress.loaded, total: a.total + w.progress.total }), {
    loaded: 0,
    total: 0,
  });
  const loadError = active.map((w) => w.error).find(Boolean) ?? null;

  const [photos, setPhotos] = useState<Photo[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [mattes, setMattes] = useState<Record<string, Matte>>({});
  const [model, setModel] = useState<MatteModel>('birefnet');
  const [bg, setBg] = useState<Background>('checker');
  const [busy, setBusy] = useState<string | null>(null);

  const [trial, setTrial] = useState<Trial | null>(null);
  const [revealed, setRevealed] = useState<Vote | null>(null);
  const [votes, setVotes] = useState<Vote[]>([]);

  const current = photos.find((p) => p.id === currentId) ?? null;
  const img = useImage(current?.url);
  const matte = currentId ? mattes[key(currentId, model)] : undefined;
  const both = loaded.length === 2;

  // ---- consent

  useEffect(() => {
    if (!device || !variants.length || choice) return;
    const saved = localStorage.getItem(CONSENT_KEY) as MatteVariant['key'] | null;
    const fallback = device.tier === 'A' && variants.length > 1 ? 'full' : 'light';
    setChoice(variants.some((v) => v.key === saved) ? saved : fallback);
  }, [device, variants, choice]);

  const begin = useCallback(
    (v: MatteVariant) => {
      const models = Object.keys(v.models) as MatteModel[];
      setLoaded(models);
      setModel(models.includes('birefnet') ? 'birefnet' : 'modnet');
      for (const m of models) workerFor(m).load({ type: 'load', variant: { ...v, models: { [m]: v.models[m] } } });
    },
    [workerFor],
  );

  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !choice || status !== 'idle') return;
    if (localStorage.getItem(CONSENT_KEY) === choice) {
      autoStarted.current = true;
      begin(variants.find((v) => v.key === choice)!);
    }
  }, [choice, status, variants, begin]);

  const start = () => {
    const v = variants.find((x) => x.key === choice);
    if (!v) return;
    localStorage.setItem(CONSENT_KEY, v.key);
    begin(v);
  };

  // ---- matting

  const mattesRef = useRef(mattes);
  mattesRef.current = mattes;
  const ensure = useCallback(
    async (p: Photo, m: MatteModel): Promise<Matte> => {
      const k = key(p.id, m);
      if (mattesRef.current[k]) return mattesRef.current[k];
      const r = await workerFor(m).request<Matte>({ type: 'cut', url: new URL(p.url, location.href).href, model: m });
      setMattes((ms) => ({ ...ms, [k]: r }));
      return r;
    },
    [workerFor],
  );

  const show = useCallback(
    async (p: Photo, m: MatteModel) => {
      setCurrentId(p.id);
      setRevealed(null);
      setTrial(null);
      setCutError(null);
      setBusy(`Cutting out with ${MATTE_MODELS[m].name}…`);
      try {
        await ensure(p, m);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (m === 'birefnet') setGpuError(msg);
        else setCutError(msg);
      } finally {
        setBusy(null);
      }
    },
    [ensure],
  );

  const modnetOnly = () => {
    setGpuError(null);
    setLoaded(['modnet']);
    setModel('modnet');
    if (current) show(current, 'modnet');
  };

  const seeded = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || seeded.current) return;
    seeded.current = true;
    const items = SAMPLES.map((s) => ({ id: `s-${s.file}`, name: s.name, url: sampleUrl(s) }));
    setPhotos(items);
    show(items[4] ?? items[0], loaded.includes('birefnet') ? 'birefnet' : 'modnet');
  }, [status, show, loaded]);

  const addFiles = async (files: FileList) => {
    const picked = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 8);
    const fresh: Photo[] = [];
    for (const [i, f] of picked.entries()) {
      const { url } = await fitImage(f, 1024);
      fresh.push({ id: `u-${Date.now()}-${i}`, name: f.name.replace(/\.[^.]+$/, ''), url });
    }
    if (!fresh.length) return;
    setPhotos((ps) => [...ps, ...fresh]);
    show(fresh[0], model);
  };

  const savePng = () => {
    if (!img || !matte || !current) return;
    cutout(img, matte).toBlob((b) => {
      if (!b) return;
      const url = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${current.name}-cutout.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  };

  // ---- blind comparison

  const newTrial = async () => {
    if (!current || !both) return;
    setRevealed(null);
    setBusy('Preparing both cut-outs…');
    try {
      await ensure(current, 'modnet');
      await ensure(current, 'birefnet');
      setTrial({ photoId: current.id, left: Math.random() < 0.5 ? 'modnet' : 'birefnet' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGpuError(msg);
    } finally {
      setBusy(null);
    }
  };

  const vote = (c: Vote['choice']) => {
    if (!trial) return;
    const a = mattes[key(trial.photoId, 'modnet')];
    const b = mattes[key(trial.photoId, 'birefnet')];
    const v: Vote = { ...trial, choice: c, iou: iou(a.alpha, b.alpha) };
    setVotes((vs) => [...vs.filter((x) => x.photoId !== trial.photoId), v]);
    setRevealed(v);
    setTrial(null);
  };

  const winner = (v: Vote): MatteModel | null =>
    v.choice === 'tie' ? null : v.choice === 'left' ? v.left : v.left === 'modnet' ? 'birefnet' : 'modnet';
  const wins = (m: MatteModel) => votes.filter((v) => winner(v) === m).length;
  const ties = votes.filter((v) => v.choice === 'tie').length;

  const other = currentId && both ? mattes[key(currentId, model === 'modnet' ? 'birefnet' : 'modnet')] : undefined;

  // ---------------------------------------------------------------- render

  const gateOptions: GateOption[] = variants.map((v) => ({
    key: v.key,
    title: v.key === 'light' ? 'Light · MODNet' : 'Full · MODNet + BiRefNet',
    detail:
      v.key === 'light'
        ? `int8 · CPU · about ${v.sizeMB} MB`
        : `${v.models.birefnet?.dtype} · GPU · about ${v.sizeMB} MB`,
    note:
      v.key === 'light'
        ? 'Any device. Best on photos of people; try a selfie.'
        : 'Desktop GPU. Cuts out buildings, products, anything; a few GPUs cannot run it.',
  }));

  return (
    <>
      <Layer id="play">
        <p className="plate-handoff small">
          This plate compares two models. To finish a cut-out for real, with a brush, full-size export and clean edges, use the{' '}
          <Link href="/studio/cut-out">Pro cut-out</Link> in the Studio.
        </p>
        {status === 'ready' && <ModelSwitch storageKey={CONSENT_KEY} current={choice} options={gateOptions} />}
        {status !== 'ready' ? (
          <ModelGate
            intro={
              <>
                <span className="label accent">This plate cuts photos out on your device</span>
                <p style={{ marginTop: '0.4rem' }}>
                  Nothing is uploaded: the models download once from the Hugging Face CDN and run in your browser. The
                  light variant brings only MODNet, a tiny portrait specialist. The full variant adds BiRefNet lite, a
                  large generalist that cuts out anything, and unlocks the blind comparison in Measure.
                </p>
              </>
            }
            options={gateOptions}
            storageKey={CONSENT_KEY}
            choice={choice}
            onChoose={(k) => setChoice(k as MatteVariant['key'])}
            onStart={start}
            status={status}
            progress={progress}
            error={loadError}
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
                  onClick={() => show(p, model)}
                  disabled={!!busy}
                  title={p.name}
                />
              ))}
            </div>
            <div className="d3-grid">
              <div className="cut-stage">
                {img && matte ? (
                  <Composite img={img} matte={matte} bg={bg} />
                ) : (
                  <div className="es-empty">{busy ?? (cutError ? `Could not cut out this photo: ${cutError}` : 'Pick a photo.')}</div>
                )}
              </div>
              <div style={{ display: 'grid', gap: '0.9rem', alignContent: 'start' }}>
                {model === 'modnet' && matte && matteStats(matte.alpha).bg > 0.98 && (
                  <div className="panel small">
                    <span className="label accent">MODNet found no one here</span>
                    <p style={{ margin: '0.4rem 0 0' }}>
                      It was trained only on portraits, so to MODNet a building is all background. Drop in a photo of a
                      person and watch the same 6 MB model cut out hair strand by strand.
                    </p>
                  </div>
                )}
                {gpuError && (
                  <GpuRefused
                    message={gpuError}
                    onModnet={modnetOnly}
                  />
                )}
                {both && (
                  <div className="panel" style={{ display: 'grid', gap: '0.5rem' }}>
                    <span className="label accent">Model</span>
                    <div className="row">
                      {(['birefnet', 'modnet'] as MatteModel[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className="chip"
                          aria-pressed={model === m}
                          disabled={!!busy}
                          onClick={() => {
                            setModel(m);
                            if (current) show(current, m);
                          }}
                        >
                          {MATTE_MODELS[m].name}
                        </button>
                      ))}
                    </div>
                    <span className="small muted">{MATTE_MODELS[model].kind}. Switch to see how a specialist handles a building.</span>
                  </div>
                )}
                <div className="panel" style={{ display: 'grid', gap: '0.5rem' }}>
                  <span className="label accent">Background</span>
                  <div className="row">
                    {BACKGROUNDS.map((b) => (
                      <button key={b.key} type="button" className="chip" aria-pressed={bg === b.key} onClick={() => setBg(b.key)}>
                        {b.label}
                      </button>
                    ))}
                  </div>
                  <span className="small muted">Black and white are the honest tests: halos and leftover sky show up at once.</span>
                </div>
                <div className="row">
                  <button type="button" className="btn ghost" onClick={savePng} disabled={!matte}>
                    Save transparent PNG
                  </button>
                  {matte && (
                    <span className="label">
                      {Math.round(matte.ms)} ms on your {model === 'birefnet' ? 'GPU' : 'CPU'}
                    </span>
                  )}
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
            A cut-out is not a yes-or-no mask. Every pixel gets an alpha value between 0 and 1: the share of that pixel
            that belongs to the foreground. A strand of hair or the edge of a railing covers only part of a pixel, so its
            colour is a blend of subject and background. Compositing reverses the blend: <span className="mono">I = αF + (1 − α)B</span>.
            Segmentation answers &ldquo;which object?&rdquo;; matting answers &ldquo;how much of this pixel?&rdquo;.
          </p>
        </div>
        {matte && (
          <div style={{ display: 'grid', gap: '1.2rem', marginTop: '1rem' }}>
            <div className="seg-inside">
              <MatteView matte={matte} />
              <div style={{ display: 'grid', gap: '0.9rem' }}>
                <div className="stats">
                  {(() => {
                    const s = matteStats(matte.alpha);
                    return (
                      <>
                        <div className="stat">
                          <b>{pct(s.fg)}</b>
                          <span className="label">certain foreground</span>
                        </div>
                        <div className="stat">
                          <b>{pct(s.bg)}</b>
                          <span className="label">certain background</span>
                        </div>
                        <div className="stat">
                          <b className="accent-text">{pct(s.soft)}</b>
                          <span className="label">soft edge (green)</span>
                        </div>
                      </>
                    );
                  })()}
                </div>
                <p className="small muted" style={{ margin: 0 }}>
                  {MATTE_MODELS[model].name} ({MATTE_MODELS[model].kind}) saw the photo at {MATTE_MODELS[model].input}. The
                  green band is every pixel the model left partly transparent. MODNet was trained only on people, so on a
                  building it often has no idea what the subject is. BiRefNet was trained on a dichotomous segmentation set
                  of very fine structures, and works at 1024 pixels with a second pass that looks back at the full-resolution
                  image to sharpen edges.
                </p>
              </div>
            </div>
            {other && (
              <div className="seg-inside">
                <DiffView a={matte} b={other} />
                <div className="prose small">
                  <span className="label accent">Where the two models disagree</span>
                  <p style={{ marginTop: '0.4rem' }}>
                    Brighter means a bigger difference in alpha. Agreement (IoU of the two cut-outs at α &gt; 0.5):{' '}
                    <b>{iou(matte.alpha, other.alpha).toFixed(2)}</b>. Disagreement concentrates exactly where matting is
                    hard: thin structures, sky seen through openings, and subjects only one of the models was trained for.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </Layer>

      <Layer id="lineage">
        <Timeline steps={LINEAGE} />
      </Layer>

      <Layer id="measure">
        <div className="prose">
          <p>
            There is no ground-truth matte for your photo, so this plate measures the way modern generative models are
            often ranked: blind pairwise preference. You see two cut-outs side by side on a black background, without
            knowing which model made which. Pick the better one; the names are revealed after you vote, and the tally
            builds up across photos.
          </p>
        </div>
        {!both ? (
          <p className="muted small">
            The blind comparison needs both models.{' '}
            {gpuError || loaded.length === 1
              ? 'Only MODNet is running on this device, so there is nothing to compare it with.'
              : 'Choose the Full variant (desktop GPU) in Play.'}
          </p>
        ) : (
          <div style={{ display: 'grid', gap: '1.1rem', marginTop: '1rem' }}>
            {!trial && (
              <div className="row">
                <button type="button" className="btn" onClick={newTrial} disabled={!current || !!busy}>
                  {revealed ? 'Compare again on this photo' : 'Start a blind comparison'}
                </button>
                <span className="small muted">{busy ?? 'Pick a different photo in Play to vary the test.'}</span>
              </div>
            )}
            {trial && img && (
              <>
                <div className="ab-grid">
                  {(['left', 'right'] as const).map((side) => {
                    const m: MatteModel = side === 'left' ? trial.left : trial.left === 'modnet' ? 'birefnet' : 'modnet';
                    return (
                      <div key={side} className="ab-cell">
                        <Composite img={img} matte={mattes[key(trial.photoId, m)]} bg="black" />
                        <span className="label">{side}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="row">
                  <button type="button" className="btn" onClick={() => vote('left')}>
                    Left is better
                  </button>
                  <button type="button" className="btn" onClick={() => vote('right')}>
                    Right is better
                  </button>
                  <button type="button" className="btn ghost" onClick={() => vote('tie')}>
                    Tie
                  </button>
                </div>
              </>
            )}
            {revealed && (
              <p className="small" style={{ margin: 0 }}>
                Left was <b>{MATTE_MODELS[revealed.left].name}</b>, right was{' '}
                <b>{MATTE_MODELS[revealed.left === 'modnet' ? 'birefnet' : 'modnet'].name}</b>. The two cut-outs overlap
                with IoU {revealed.iou.toFixed(2)}.
              </p>
            )}
            <div className="stats">
              <div className="stat">
                <b>{wins('birefnet')}</b>
                <span className="label">BiRefNet lite wins</span>
              </div>
              <div className="stat">
                <b>{wins('modnet')}</b>
                <span className="label">MODNet wins</span>
              </div>
              <div className="stat">
                <b>{ties}</b>
                <span className="label">ties</span>
              </div>
              <div className="stat">
                <b>{votes.length ? (votes.reduce((s, v) => s + v.iou, 0) / votes.length).toFixed(2) : 'n/a'}</b>
                <span className="label">mean agreement (IoU)</span>
              </div>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              One vote per photo. Try your own portraits as well as the buildings: a fair benchmark covers the cases each
              model was built for, not just one.
            </p>
          </div>
        )}
      </Layer>
    </>
  );
}

// ---------------------------------------------------------------- pieces

function GpuRefused({ message, onModnet }: { message: string; onModnet: () => void }) {
  const limit = message.match(/Current: (\d+), Max is (\d+)/);
  return (
    <div className="panel" style={{ display: 'grid', gap: '0.7rem', borderColor: 'var(--accent)' }}>
      <span className="label accent">Your graphics card refused BiRefNet</span>
      <p className="small" style={{ margin: 0 }}>
        {limit ? (
          <>
            One layer of the network needs a shader that reads {limit[1]} buffers at once; WebGPU on your GPU allows{' '}
            {limit[2]}. That is a hardware limit, not a bug in your browser.
          </>
        ) : (
          <>The GPU could not run this model ({message.slice(0, 140)}).</>
        )}{' '}
        The CPU is no way out either: at its fixed 1024 by 1024 input, the model needs more memory than a browser tab
        can give WebAssembly. This is the everyday reality of shipping models to the web: where a model can run is
        decided by the hardware it meets.
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={onModnet}>
          Continue with MODNet
        </button>
      </div>
    </div>
  );
}

function Composite({ img, matte, bg }: { img: HTMLImageElement; matte: Matte; bg: Background }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const cut = useMemo(() => cutout(img, matte), [img, matte]);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, matte.width, matte.height);
    paintBackground(ctx, img, matte.width, matte.height, bg);
    ctx.drawImage(cut, 0, 0);
  }, [img, matte, bg, cut]);
  return <canvas ref={canvas} width={matte.width} height={matte.height} className="cut-canvas" />;
}

function MatteView({ matte }: { matte: Matte }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const px = ctx.createImageData(matte.width, matte.height);
    for (let i = 0; i < matte.alpha.length; i++) {
      const a = matte.alpha[i];
      const soft = a > SOFT_LO && a < SOFT_HI;
      px.data[i * 4] = soft ? 0 : a;
      px.data[i * 4 + 1] = soft ? 177 : a;
      px.data[i * 4 + 2] = soft ? 64 : a;
      px.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(px, 0, 0);
  }, [matte]);
  return <canvas ref={canvas} width={matte.width} height={matte.height} className="cut-canvas" />;
}

function DiffView({ a, b }: { a: Matte; b: Matte }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c || a.alpha.length !== b.alpha.length) return;
    const ctx = c.getContext('2d')!;
    const px = ctx.createImageData(a.width, a.height);
    for (let i = 0; i < a.alpha.length; i++) {
      const d = Math.abs(a.alpha[i] - b.alpha[i]) / 255;
      px.data[i * 4] = 15 + (240 - 15) * d;
      px.data[i * 4 + 1] = 23 + (140 - 23) * d;
      px.data[i * 4 + 2] = 42 + (40 - 42) * d;
      px.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(px, 0, 0);
  }, [a, b]);
  return <canvas ref={canvas} width={a.width} height={a.height} className="cut-canvas" />;
}

const LINEAGE: TimelineStep[] = [
  {
    year: '1984',
    title: 'Compositing Digital Images',
    body: 'Porter and Duff formalise the alpha channel and the “over” operator. Every cut-out on this page is composited with their equation.',
    href: 'https://dl.acm.org/doi/10.1145/964965.808606',
  },
  {
    year: '2017',
    title: 'Deep Image Matting',
    body: 'Xu et al. train a network to predict alpha from a photo plus a hand-drawn trimap (foreground, background, unknown). Quality jumps, but someone still draws the trimap.',
    href: 'https://arxiv.org/abs/1703.03872',
  },
  {
    year: '2020',
    title: 'U²-Net',
    body: 'Qin et al. propose a nested U-shaped network for salient object detection. It powers the first wave of one-click background removers.',
    href: 'https://arxiv.org/abs/2005.09007',
  },
  {
    year: '2020',
    title: 'MODNet: Is a Green Screen Really Necessary for Real-Time Portrait Matting?',
    body: 'Ke et al. drop the trimap for portraits by splitting the problem into semantics, detail and fusion. Small enough for real-time video, and for any phone.',
    href: 'https://arxiv.org/abs/2011.11961',
  },
  {
    year: '2022',
    title: 'Highly Accurate Dichotomous Image Segmentation (DIS)',
    body: 'Qin et al. release DIS5K, a dataset of objects with extremely fine structure (bicycle spokes, lattices, plants), and IS-Net trained on it.',
    href: 'https://arxiv.org/abs/2203.03041',
  },
  {
    year: '2024',
    title: 'BiRefNet: Bilateral Reference for High-Resolution Dichotomous Image Segmentation',
    body: 'Zheng et al. add a reference path back to the full-resolution image so the network can recover fine edges at 1024 pixels and beyond. The generalist on this page is its lite variant.',
    href: 'https://arxiv.org/abs/2401.03407',
  },
  {
    year: '2026',
    title: 'Field note: cut-outs as the first step of AI product photography',
    body: 'In an AI product-photography pipeline a clean matte is what lets a product be relit and placed into a generated scene without halos. A bad edge here becomes a visible seam in every image after it.',
    mine: true,
  },
];
