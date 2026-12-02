'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LineChart from '@/components/LineChart';
import { Layer } from '@/components/PlateLayout';
import Timeline, { type TimelineStep } from '@/components/Timeline';
import { SAMPLES, sampleUrl } from '@/lib/samples';
import { useModelWorker } from '@/lib/useModelWorker';
import { alphaBar, rng, T_STEPS, type Shape } from './diffusion';
import type { BenchRow, DiffRequest, DiffResponse, SampleRun } from './protocol';

type Trained = Extract<DiffResponse, { type: 'trained' }>;
type Sampled = Extract<DiffResponse, { type: 'sampled' }>;
type Fielded = Extract<DiffResponse, { type: 'fielded' }>;
type Benched = Extract<DiffResponse, { type: 'benched' }>;

const ITERATIONS = 2500;
const BATCH = 128;
const STEP_OPTIONS = [1, 2, 5, 10, 20, 50, 100];
const N_SAMPLES = 400;
const SHAPES: { key: Shape; label: string }[] = [
  { key: 'facade', label: 'facade' },
  { key: 'spiral', label: 'spiral' },
  { key: 'moons', label: 'two moons' },
];
const FORWARD_T = 1000;

export default function DenoisingTheater() {
  const [progress, setProgress] = useState<{ iteration: number; loss: number; preview?: Float32Array } | null>(null);
  const [benchRows, setBenchRows] = useState<BenchRow[]>([]);
  const factory = useCallback(() => new Worker(new URL('./diffusion.worker.ts', import.meta.url), { type: 'module' }), []);
  const worker = useModelWorker<DiffRequest, DiffResponse>(factory, (m) => {
    if (m.type === 'trainProgress')
      setProgress((p) => ({ iteration: m.iteration, loss: m.loss, preview: m.preview ?? p?.preview }));
    if (m.type === 'benchProgress') setBenchRows((rows) => [...rows, m.row]);
  });
  const { request } = worker;

  useEffect(() => {
    if (worker.status === 'idle') worker.load({ type: 'load' });
  }, [worker]);

  const [shape, setShape] = useState<Shape>('facade');
  const [trained, setTrained] = useState<(Trained & { shape: Shape }) | null>(null);
  const [training, setTraining] = useState(false);
  const [steps, setSteps] = useState(20);
  const [eta, setEta] = useState<0 | 1>(0);
  const [seed, setSeed] = useState(1);
  const [run, setRun] = useState<SampleRun | null>(null);
  const [k, setK] = useState(0);
  const [fieldData, setFieldData] = useState<Float32Array | null>(null);
  const [bench, setBench] = useState<Benched | null>(null);
  const [benching, setBenching] = useState(false);

  const train = async (resume = false) => {
    setTraining(true);
    if (!resume) {
      setTrained(null);
      setRun(null);
    }
    setBench(null);
    setBenchRows([]);
    setProgress(null);
    try {
      const r = await request<Trained>({ type: 'train', shape, iterations: ITERATIONS, batch: BATCH, resume });
      setTrained({ ...r, shape });
    } finally {
      setTraining(false);
    }
  };

  // Sample whenever the sampler settings change.
  useEffect(() => {
    if (!trained) return;
    let alive = true;
    request<Sampled>({ type: 'sample', steps, eta, n: N_SAMPLES, seed })
      .then((r) => {
        if (!alive) return;
        setRun(r);
        setK(r.times.length);
      })
      // The worker restarted (for example after a reload in development) and lost its weights.
      .catch(() => alive && setTrained(null));
    return () => {
      alive = false;
    };
  }, [trained, steps, eta, seed, request]);

  // The field the sampler follows at the current step.
  const tNow = run ? (k < run.times.length ? run.times[k] : 1) : T_STEPS;
  useEffect(() => {
    if (!trained) return;
    let alive = true;
    request<Fielded>({ type: 'field', t: tNow, grid: 17 })
      .then((r) => alive && setFieldData(r.field))
      .catch(() => alive && setFieldData(null));
    return () => {
      alive = false;
    };
  }, [trained, tNow, request]);

  const runBench = async () => {
    setBenching(true);
    setBenchRows([]);
    try {
      setBench(await request<Benched>({ type: 'bench', steps: STEP_OPTIONS, n: 600 }));
    } finally {
      setBenching(false);
    }
  };

  const lastLoss = trained?.losses[trained.losses.length - 1];
  const rows = bench?.rows ?? benchRows;

  return (
    <>
      <Layer id="play">
        <div style={{ display: 'grid', gap: '2rem' }}>
          <ForwardProcess />

          <div style={{ display: 'grid', gap: '0.9rem' }}>
            <div className="prose">
              <span className="label accent">2 · Reverse: a diffusion model trained in your browser</span>
              <p style={{ marginTop: '0.4rem' }}>
                The same idea as Stable Diffusion, shrunk until it fits in a page: {trained?.params.toLocaleString() ?? '5,506'}{' '}
                parameters learn to predict the noise that was added to points on a shape. Then they run backwards from
                pure static. No download: it trains right here on your CPU in about fifteen seconds.
              </p>
            </div>
            <div className="row">
              {SHAPES.map((s) => (
                <button key={s.key} type="button" className="chip" aria-pressed={shape === s.key} onClick={() => setShape(s.key)} disabled={training}>
                  {s.label}
                </button>
              ))}
              <button type="button" className="btn" onClick={() => train(false)} disabled={training || worker.status !== 'ready'}>
                {training ? 'Training…' : trained ? 'Start over' : 'Train the model'}
              </button>
              {trained && trained.shape === shape && (
                <button type="button" className="btn ghost" onClick={() => train(true)} disabled={training}>
                  Keep training (+{ITERATIONS.toLocaleString()} steps)
                </button>
              )}
              {training && progress && (
                <span className="label">
                  step {progress.iteration} of {ITERATIONS} · loss {progress.loss.toFixed(3)}
                </span>
              )}
            </div>
            {training && (
              <div className="progress">
                <i style={{ width: `${progress ? Math.round((progress.iteration / ITERATIONS) * 100) : 0}%` }} />
              </div>
            )}

            <div className="dt-grid">
              <div className="dt-stage">
                <Particles
                  run={trained ? run : null}
                  k={k}
                  field={trained ? fieldData : null}
                  preview={!trained ? progress?.preview ?? null : null}
                  target={trained?.target ?? null}
                />
              </div>
              <div style={{ display: 'grid', gap: '0.9rem', alignContent: 'start' }}>
                {trained ? (
                  <>
                    <div className="panel" style={{ display: 'grid', gap: '0.6rem' }}>
                      <span className="label accent">Sampler</span>
                      <div className="row">
                        <button type="button" className="chip" aria-pressed={eta === 0} onClick={() => setEta(0)}>
                          deterministic (DDIM)
                        </button>
                        <button type="button" className="chip" aria-pressed={eta === 1} onClick={() => setEta(1)}>
                          stochastic (DDPM)
                        </button>
                      </div>
                      <span className="label">Steps</span>
                      <div className="row">
                        {STEP_OPTIONS.map((s) => (
                          <button key={s} type="button" className="chip" aria-pressed={steps === s} onClick={() => setSteps(s)}>
                            {s}
                          </button>
                        ))}
                      </div>
                      <button type="button" className="btn ghost" style={{ justifySelf: 'start' }} onClick={() => setSeed((x) => x + 1)}>
                        New static
                      </button>
                    </div>
                    {run && (
                      <div className="panel" style={{ display: 'grid', gap: '0.4rem' }}>
                        <label className="label accent" htmlFor="scrub">
                          Step {k} of {run.times.length} · noise level t = {tNow}
                        </label>
                        <input id="scrub" type="range" min={0} max={run.times.length} value={k} onChange={(e) => setK(Number(e.target.value))} />
                        <span className="small muted">
                          Scrub back to step 0: pure Gaussian static. The arrows show where the model thinks each spot
                          should move at this noise level; trails show the path of 40 particles.
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="panel small muted">
                    {training
                      ? 'Every 500 steps the plate samples the half-trained model, so you can watch the shape emerge.'
                      : 'Pick a shape and train. The faint grey points are the training data; the model never sees them as a picture, only as noisy coordinates.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </Layer>

      <Layer id="inside">
        <div className="prose">
          <p>
            Training is one simple game repeated thousands of times. Take a point from the shape, pick a random noise
            level t, mix in Gaussian noise accordingly, and ask the network: what noise did I add? The loss is the
            squared error of that guess. Knowing the noise is the same as knowing the clean point, so a network that
            plays this game well can walk any static back towards the shape, one small step at a time.
          </p>
          <p>
            Image diffusion models play exactly this game with millions of pixels (or latent values) instead of two
            coordinates, a U-Net or transformer instead of a three-layer MLP, and a text prompt as an extra input.
          </p>
        </div>
        {trained && (
          <div style={{ display: 'grid', gap: '1.2rem', marginTop: '1rem' }}>
            <div className="stats">
              <div className="stat">
                <b>{trained.params.toLocaleString()}</b>
                <span className="label">parameters</span>
              </div>
              <div className="stat">
                <b>{(trained.ms / 1000).toFixed(1)} s</b>
                <span className="label">training on your CPU</span>
              </div>
              <div className="stat">
                <b>{(trained.totalIterations * BATCH).toLocaleString()}</b>
                <span className="label">noisy examples seen</span>
              </div>
              <div className="stat">
                <b>{lastLoss?.toFixed(3)}</b>
                <span className="label">final loss (pure guessing: 1.0)</span>
              </div>
            </div>
            <LineChart
              series={[
                {
                  name: 'Training loss',
                  color: 'var(--accent)',
                  points: trained.losses.map((y, i) => ({ x: (i + 1) * 25, y })),
                },
              ]}
              xLabel="training step"
              yLabel="loss"
              xTicks={Array.from({ length: Math.round(trained.totalIterations / 500) + 1 }, (_, i) => i * 500).filter(
                (x, i, a) => a.length <= 8 || i % Math.ceil(a.length / 8) === 0,
              )}
              height={200}
            />
            <p className="small muted" style={{ margin: 0 }}>
              The loss never reaches zero, and should not: at high noise levels the added noise is genuinely
              unpredictable. What the network learns is the best guess on average.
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
            Every sampling step costs one full pass of the network, so for real image models the number of steps is
            the bill. How much quality do fewer steps cost? The plate draws {600} points with each step count and both
            samplers, then scores them with the sliced Wasserstein distance to fresh points from the true shape: the
            average distance the generated cloud would have to move to become the real one. Lower is better.
          </p>
        </div>
        {!trained ? (
          <p className="muted small">Train the model in Play first.</p>
        ) : (
          <div style={{ display: 'grid', gap: '1.1rem', marginTop: '1rem' }}>
            <div className="row">
              <button type="button" className="btn" onClick={runBench} disabled={benching}>
                {benching ? `Running ${rows.length} of ${STEP_OPTIONS.length * 2}…` : 'Run the benchmark'}
              </button>
              <span className="small muted">14 sampling runs, about ten seconds.</span>
            </div>
            {rows.length > 0 && (
              <LineChart
                series={[
                  {
                    name: 'Deterministic (DDIM)',
                    color: 'var(--accent)',
                    points: rows.filter((r) => r.eta === 0).map((r) => ({ x: r.steps, y: r.swd })),
                  },
                  {
                    name: 'Stochastic (DDPM)',
                    color: 'var(--ink)',
                    dashed: true,
                    points: rows.filter((r) => r.eta === 1).map((r) => ({ x: r.steps, y: r.swd })),
                  },
                ]}
                refs={bench ? [{ y: bench.floor, label: 'real vs real' }] : []}
                xLabel="sampling steps"
                yLabel="distance to the real shape"
                logX
                yMax={Math.min(0.5, Math.max(...rows.map((r) => r.swd)) * 1.05)}
                formatY={(y) => y.toFixed(2)}
              />
            )}
            {bench && (
              <p className="small muted" style={{ margin: 0 }}>
                Pure static scores {bench.noise.toFixed(2)}; two independent samples of the real shape score{' '}
                {bench.floor.toFixed(3)}, the best any sampler can hope for. One step from pure noise is off the chart:
                the model can only guess the average, then gets clipped. Look for the knee where both curves flatten: past it,
                extra steps buy almost nothing. Which sampler wins varies with how well the model is trained: the
                deterministic one tends to hold up better at very few steps, the stochastic one can correct its own
                mistakes given many. Few-step samplers and distilled models such as SD-Turbo exist to push that knee to
                the left.
              </p>
            )}
          </div>
        )}
      </Layer>
    </>
  );
}

// ---------------------------------------------------------------- forward process

function ForwardProcess() {
  const [photo, setPhoto] = useState(SAMPLES[5]);
  const [t, setT] = useState(250);
  const [kind, setKind] = useState<'linear' | 'cosine'>('cosine');
  const schedules = useMemo(() => ({ linear: alphaBar('linear', FORWARD_T), cosine: alphaBar('cosine', FORWARD_T) }), []);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pixels, setPixels] = useState<{ data: Float32Array; noise: Float32Array; w: number; h: number } | null>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const w = 320;
      const h = Math.round((img.naturalHeight / img.naturalWidth) * w);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);
      const px = ctx.getImageData(0, 0, w, h).data;
      const data = new Float32Array(w * h * 3);
      const r = rng(42);
      const noise = new Float32Array(w * h * 3);
      for (let i = 0; i < w * h; i++)
        for (let ch = 0; ch < 3; ch++) {
          data[i * 3 + ch] = (px[i * 4 + ch] / 255) * 2 - 1;
          noise[i * 3 + ch] = r.normal();
        }
      setPixels({ data, noise, w, h });
    };
    img.src = sampleUrl(photo);
  }, [photo]);

  const ab = schedules[kind][t];
  useEffect(() => {
    const c = canvas.current;
    if (!c || !pixels) return;
    const { data, noise, w, h } = pixels;
    const ctx = c.getContext('2d')!;
    const out = ctx.createImageData(w, h);
    const sa = Math.sqrt(ab);
    const sb = Math.sqrt(1 - ab);
    for (let i = 0; i < w * h; i++) {
      for (let ch = 0; ch < 3; ch++) out.data[i * 4 + ch] = ((sa * data[i * 3 + ch] + sb * noise[i * 3 + ch] + 1) / 2) * 255;
      out.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
  }, [pixels, ab]);

  const snrSeries = (['cosine', 'linear'] as const).map((s) => ({
    name: s === 'cosine' ? 'Cosine schedule' : 'Linear schedule',
    color: s === 'cosine' ? 'var(--accent)' : 'var(--ink)',
    dashed: s === 'linear',
    points: Array.from({ length: 41 }, (_, i) => {
      const tt = Math.max(1, i * 25);
      return { x: tt, y: schedules[s][tt] };
    }),
  }));

  return (
    <div style={{ display: 'grid', gap: '0.9rem' }}>
      <div className="prose">
        <span className="label accent">1 · Forward: drown a photo in noise</span>
        <p style={{ marginTop: '0.4rem' }}>
          Every diffusion model starts from a fixed recipe for destroying images: at step t, keep √ᾱ of the picture and
          add √(1 − ᾱ) of Gaussian noise. The schedule decides how fast the picture fades.
        </p>
      </div>
      <div className="seg-strip" role="listbox" aria-label="Photos">
        {SAMPLES.map((s) => (
          <button
            key={s.file}
            type="button"
            role="option"
            aria-selected={s.file === photo.file}
            className="seg-thumb"
            style={{ backgroundImage: `url(${sampleUrl(s)})` }}
            onClick={() => setPhoto(s)}
            title={s.name}
          />
        ))}
      </div>
      <div className="dt-grid">
        <div className="dt-photo">
          <canvas ref={canvas} width={pixels?.w ?? 320} height={pixels?.h ?? 240} />
        </div>
        <div style={{ display: 'grid', gap: '0.8rem', alignContent: 'start' }}>
          <div className="panel" style={{ display: 'grid', gap: '0.5rem' }}>
            <label className="label accent" htmlFor="fwd-t">
              t = {t} of {FORWARD_T} · signal kept {(Math.sqrt(ab) * 100).toFixed(0)}%
            </label>
            <input id="fwd-t" type="range" min={0} max={FORWARD_T} value={t} onChange={(e) => setT(Number(e.target.value))} />
            <div className="row">
              <button type="button" className="chip" aria-pressed={kind === 'cosine'} onClick={() => setKind('cosine')}>
                cosine
              </button>
              <button type="button" className="chip" aria-pressed={kind === 'linear'} onClick={() => setKind('linear')}>
                linear
              </button>
            </div>
          </div>
          <LineChart
            series={snrSeries}
            xLabel="step t"
            yLabel="share of signal (ᾱ)"
            marker={Math.max(1, t)}
            xTicks={[0, 250, 500, 750, 1000]}
            yMin={0}
            yMax={1}
            height={200}
          />
          <span className="small muted">
            The linear schedule from the original DDPM paper destroys the image long before the last step; the cosine
            schedule spreads the destruction evenly, so fewer steps are wasted on pure noise.
          </span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- particles

function Particles(props: {
  run: SampleRun | null;
  k: number;
  field: Float32Array | null;
  preview: Float32Array | null;
  target: Float32Array | null;
}) {
  const { run, k, field, preview, target } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const S = 560;
  const toPx = (v: number) => ((v + 1.6) / 3.2) * S;

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const css = getComputedStyle(c);
    const accent = css.getPropertyValue('--accent').trim() || '#006b2b';
    const ink = css.getPropertyValue('--ink').trim() || '#000000';
    const muted = css.getPropertyValue('--ink-muted').trim() || '#64748b';
    ctx.clearRect(0, 0, S, S);

    const dots = (pts: Float32Array, color: string, r: number, alpha: number) => {
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      for (let i = 0; i < pts.length; i += 2) {
        ctx.beginPath();
        ctx.arc(toPx(pts[i]), S - toPx(pts[i + 1]), r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    if (target) dots(target, muted, 1.6, 0.25);
    if (field) {
      ctx.strokeStyle = muted;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      for (let i = 0; i < field.length; i += 4) {
        const x = toPx(field[i]);
        const y = S - toPx(field[i + 1]);
        const len = Math.hypot(field[i + 2], field[i + 3]) || 1;
        const sc = Math.min(1, len) * 13;
        const dx = (field[i + 2] / len) * sc;
        const dy = (-field[i + 3] / len) * sc;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + dx, y + dy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x + dx, y + dy, 1.4, 0, Math.PI * 2);
        ctx.fillStyle = muted;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (preview) dots(preview, accent, 2.4, 0.85);
    if (run) {
      const steps = run.times.length;
      const at = (p: number, s: number) => [run.paths[(p * (steps + 1) + s) * 2], run.paths[(p * (steps + 1) + s) * 2 + 1]];
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1;
      for (let p = 0; p < 40; p++) {
        ctx.beginPath();
        for (let s = 0; s <= k; s++) {
          const [x, y] = at(p, s);
          if (s === 0) ctx.moveTo(toPx(x), S - toPx(y));
          else ctx.lineTo(toPx(x), S - toPx(y));
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const n = run.samples.length / 2;
      const now = new Float32Array(n * 2);
      for (let p = 0; p < n; p++) {
        const [x, y] = at(p, k);
        now[2 * p] = x;
        now[2 * p + 1] = y;
      }
      dots(now, accent, 2.4, 0.9);
    }
  }, [run, k, field, preview, target]);

  return <canvas ref={canvas} width={S} height={S} className="dt-canvas" aria-label="Particles moving from noise to the shape" />;
}

const LINEAGE: TimelineStep[] = [
  {
    year: '2015',
    title: 'Deep Unsupervised Learning using Nonequilibrium Thermodynamics',
    body: 'Sohl-Dickstein et al. propose learning to reverse a gradual noising process. The idea waits five years for its moment.',
    href: 'https://arxiv.org/abs/1503.03585',
  },
  {
    year: '2020',
    title: 'DDPM: Denoising Diffusion Probabilistic Models',
    body: 'Ho et al. simplify training to “predict the added noise” and reach GAN-level image quality. The training game on this page is theirs.',
    href: 'https://arxiv.org/abs/2006.11239',
  },
  {
    year: '2020',
    title: 'DDIM: Denoising Diffusion Implicit Models',
    body: 'Song et al. show the same trained network can be sampled deterministically and with far fewer steps: the orange line in Measure.',
    href: 'https://arxiv.org/abs/2010.02502',
  },
  {
    year: '2021',
    title: 'Improved Denoising Diffusion Probabilistic Models',
    body: 'Nichol and Dhariwal introduce the cosine schedule used in the forward demo and to train the model here.',
    href: 'https://arxiv.org/abs/2102.09672',
  },
  {
    year: '2021',
    title: 'Latent Diffusion (Stable Diffusion)',
    body: 'Rombach et al. run diffusion in the compressed latent space of an autoencoder, making high-resolution text-to-image affordable.',
    href: 'https://arxiv.org/abs/2112.10752',
  },
  {
    year: '2022',
    title: 'Classifier-Free Diffusion Guidance',
    body: 'Ho and Salimans steer generation towards a prompt by mixing conditional and unconditional predictions: the “guidance scale” slider in every image app.',
    href: 'https://arxiv.org/abs/2207.12598',
  },
  {
    year: '2022',
    title: 'Flow Matching for Generative Modeling',
    body: 'Lipman et al. learn straight paths from noise to data instead of a diffusion; the family behind Flux and Stable Diffusion 3.',
    href: 'https://arxiv.org/abs/2210.02747',
  },
  {
    year: '2023',
    title: 'Adversarial Diffusion Distillation (SD-Turbo)',
    body: 'Sauer et al. distil a diffusion model into one to four steps, which is what makes image generation feel instant.',
    href: 'https://arxiv.org/abs/2311.17042',
  },
  {
    year: '2026',
    title: 'Field note: steps are the bill',
    body: 'In production image and video pipelines (Flux, Seedance, Nano Banana Pro), step count and provider choice set latency and cost per request as much as quality does. Measuring that trade-off is part of shipping.',
    mine: true,
  },
];
