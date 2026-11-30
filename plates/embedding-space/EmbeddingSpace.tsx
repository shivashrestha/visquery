'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layer } from '@/components/PlateLayout';
import { useDevice } from '@/components/DeviceCard';
import Dropzone from '@/components/Dropzone';
import ModelGate, { type GateOption } from '@/components/ModelGate';
import ModelSwitch from '@/components/ModelSwitch';
import Timeline, { type TimelineStep } from '@/components/Timeline';
import { SAMPLES, fitImage, sampleUrl } from '@/lib/samples';
import { dot, mean, meanCosine, normalize, pca2, softmax, type Vec } from '@/lib/vec';
import { MODEL_ID, variantsFor, type ClipVariant } from './protocol';
import { useClip } from './useClip';

// ---------------------------------------------------------------- data

interface Item {
  id: string;
  name: string;
  url: string;
  kind: 'sample' | 'upload';
  /** Known style for samples; uploads get a right/wrong verdict from the visitor instead. */
  truth?: string;
  verdict?: boolean;
  vec?: Vec;
  failed?: boolean;
}

interface Query {
  id: string;
  text: string;
  vec: Vec;
}

const DEFAULT_LABELS = SAMPLES.map((s) => s.style).join(', ');
const DEFAULT_TEMPLATE = 'a photo of {} architecture';
const SUGGESTIONS = ['a ribbed dome', 'ornate stone cornice', 'pointed spires', 'wooden balconies', 'a red sports car'];
/** CLIP's learned logit scale (exp of the trained temperature parameter). */
const LOGIT_SCALE = 100;
const CONSENT_KEY = 'lab:clip:variant';

// ---------------------------------------------------------------- helpers

function parseLabels(raw: string): string[] {
  return Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))).slice(0, 16);
}

function predict(vec: Vec, labelVecs: Vec[], T: number) {
  const probs = softmax(labelVecs.map((l) => (LOGIT_SCALE * dot(vec, l)) / T));
  let best = 0;
  for (let i = 1; i < probs.length; i++) if (probs[i] > probs[best]) best = i;
  return { probs, best };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function centerAndNormalize(vs: Vec[]): Vec[] {
  if (!vs.length) return vs;
  const d = vs[0].length;
  const mu = new Float32Array(d);
  for (const v of vs) for (let k = 0; k < d; k++) mu[k] += v[k] / vs.length;
  return vs.map((v) => normalize(v.map((x, k) => x - mu[k])));
}

// ---------------------------------------------------------------- component

export default function EmbeddingSpace() {
  const device = useDevice();
  const clip = useClip();
  const variants = useMemo(() => (device ? variantsFor(device.webgpu, device.shaderF16) : []), [device]);
  const [choice, setChoice] = useState<ClipVariant['key'] | null>(null);

  const [items, setItems] = useState<Item[]>([]);
  const [queries, setQueries] = useState<Query[]>([]);
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [queryText, setQueryText] = useState('');
  const [busy, setBusy] = useState(false);

  const [labelsRaw, setLabelsRaw] = useState(DEFAULT_LABELS);
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);
  const [labelSet, setLabelSet] = useState<{ labels: string[]; vecs: Vec[] } | null>(null);
  const [T, setT] = useState(1);
  const [closeGap, setCloseGap] = useState(false);

  // Default variant by device tier; remembered consent loads without asking again.
  useEffect(() => {
    if (!device || !variants.length || choice) return;
    const saved = localStorage.getItem(CONSENT_KEY) as ClipVariant['key'] | null;
    const fallback = device.tier === 'A' && variants.length > 1 ? 'full' : 'light';
    setChoice(variants.some((v) => v.key === saved) ? saved : fallback);
  }, [device, variants, choice]);

  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !choice || clip.status !== 'idle') return;
    if (localStorage.getItem(CONSENT_KEY) === choice) {
      autoStarted.current = true;
      clip.load(variants.find((v) => v.key === choice)!);
    }
  }, [choice, clip, variants]);

  const start = () => {
    const v = variants.find((x) => x.key === choice);
    if (!v) return;
    localStorage.setItem(CONSENT_KEY, v.key);
    clip.load(v);
  };

  // ---- embedding

  const embedItems = useCallback(
    async (batch: Item[]) => {
      for (const it of batch) {
        try {
          const vec = normalize(await clip.embedImage(new URL(it.url, location.href).href));
          setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, vec } : x)));
        } catch {
          setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, failed: true } : x)));
        }
      }
    },
    [clip.embedImage],
  );

  const embedLabels = useCallback(
    async (raw: string, tpl: string) => {
      const labels = parseLabels(raw);
      if (!labels.length) return;
      const prompts = labels.map((l) => (tpl.includes('{}') ? tpl.replace('{}', l) : `${tpl} ${l}`));
      const vecs = (await clip.embedTexts(prompts)).map(normalize);
      setLabelSet({ labels, vecs });
    },
    [clip.embedTexts],
  );

  // Seed the plate once the model is ready.
  const seeded = useRef(false);
  useEffect(() => {
    if (clip.status !== 'ready' || seeded.current) return;
    seeded.current = true;
    const seed: Item[] = SAMPLES.map((s) => ({
      id: `s-${s.file}`,
      name: s.name,
      url: sampleUrl(s),
      kind: 'sample',
      truth: s.style,
    }));
    setItems(seed);
    (async () => {
      setBusy(true);
      await embedLabels(DEFAULT_LABELS, DEFAULT_TEMPLATE);
      await embedItems(seed);
      setBusy(false);
    })();
  }, [clip.status, embedItems, embedLabels]);

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const picked = Array.from(files)
        .filter((f) => f.type.startsWith('image/'))
        .slice(0, 24);
      const fresh: Item[] = [];
      for (const [i, f] of picked.entries()) {
        const { url } = await fitImage(f, 512);
        fresh.push({ id: `u-${Date.now()}-${i}`, name: f.name.replace(/\.[^.]+$/, ''), url, kind: 'upload' });
      }
      if (!fresh.length) return;
      setItems((xs) => [...xs, ...fresh]);
      embedItems(fresh);
    },
    [embedItems],
  );

  const runQuery = async (text: string) => {
    const t = text.trim();
    if (!t || clip.status !== 'ready') return;
    setBusy(true);
    try {
      const [v] = await clip.embedTexts([t]);
      const q = { id: `q-${Date.now()}`, text: t, vec: normalize(v) };
      setQueries((qs) => [...qs.filter((x) => x.text !== t), q].slice(-6));
      setActiveQuery(q.id);
      setQueryText('');
    } finally {
      setBusy(false);
    }
  };

  // ---- derived views

  const embedded = items.filter((i) => i.vec);
  const active = queries.find((q) => q.id === activeQuery) ?? null;

  const ranked = useMemo(() => {
    if (!active) return [];
    return embedded.map((i) => ({ item: i, score: dot(i.vec!, active.vec) })).sort((a, b) => b.score - a.score);
  }, [active, embedded]);

  const map = useMemo(() => {
    const textPts = [
      ...(labelSet?.labels.map((l, i) => ({ id: `l-${l}`, text: l, vec: labelSet.vecs[i], kind: 'label' as const })) ?? []),
      ...queries.map((q) => ({ ...q, kind: 'query' as const })),
    ];
    let imgVecs = embedded.map((i) => i.vec!);
    let txtVecs = textPts.map((t) => t.vec);
    if (closeGap) {
      // Subtract each modality's own mean: removes the offset between the two cones.
      imgVecs = centerAndNormalize(imgVecs);
      txtVecs = centerAndNormalize(txtVecs);
    }
    const vecs = [...imgVecs, ...txtVecs];
    if (vecs.length < 3) return null;
    const { points, explained } = pca2(vecs);
    const maxX = Math.max(...points.map((p) => Math.abs(p[0]))) || 1;
    const maxY = Math.max(...points.map((p) => Math.abs(p[1]))) || 1;
    const W = 600;
    const H = 450;
    const pad = 40;
    const place = ([x, y]: [number, number]) => ({
      x: W / 2 + (x / maxX) * (W / 2 - pad),
      y: H / 2 - (y / maxY) * (H / 2 - pad),
    });
    return {
      W,
      H,
      explained,
      images: embedded.map((it, i) => ({ it, ...place(points[i]) })),
      texts: textPts.map((t, i) => ({ t, ...place(points[embedded.length + i]) })),
    };
  }, [embedded, queries, labelSet, closeGap]);

  const gap = useMemo(() => {
    const imgs = embedded.map((i) => i.vec!);
    const txts = [...(labelSet?.vecs ?? []), ...queries.map((q) => q.vec)];
    if (imgs.length < 2 || txts.length < 2) return null;
    return {
      ii: meanCosine(imgs, imgs, true),
      tt: meanCosine(txts, txts, true),
      it: meanCosine(imgs, txts, false),
    };
  }, [embedded, labelSet, queries]);

  const zeroShot = useMemo(() => {
    if (!labelSet) return [];
    return embedded.map((it) => {
      const { probs, best } = predict(it.vec!, labelSet.vecs, T);
      const predicted = labelSet.labels[best];
      const correct = it.truth !== undefined ? predicted === it.truth : it.verdict;
      return { it, predicted, confidence: probs[best], correct, probs };
    });
  }, [embedded, labelSet, T]);

  const scored = zeroShot.filter((z) => z.correct !== undefined);
  const accuracy = mean(scored.map((z) => (z.correct ? 1 : 0)));
  const confidence = mean(scored.map((z) => z.confidence));

  /** Temperature scaling: the T that minimises negative log-likelihood on labelled images. */
  const fitTemperature = () => {
    if (!labelSet) return;
    const labelled = embedded
      .map((it) => ({ it, y: it.truth ? labelSet.labels.indexOf(it.truth) : -1 }))
      .filter((x) => x.y >= 0);
    if (!labelled.length) return;
    let bestT = 1;
    let bestNll = Infinity;
    for (let t = 0.1; t <= 5.0001; t += 0.05) {
      const nll = mean(labelled.map(({ it, y }) => -Math.log(predict(it.vec!, labelSet.vecs, t).probs[y] + 1e-12)));
      if (nll < bestNll) {
        bestNll = nll;
        bestT = t;
      }
    }
    setT(Math.round(bestT * 100) / 100);
  };

  const selectedItem = items.find((i) => i.id === selected && i.vec) ?? embedded[0];

  // ---------------------------------------------------------------- render

  const gateOptions: GateOption[] = variants.map((v) => ({
    key: v.key,
    title: v.key === 'light' ? 'Light' : 'Full precision',
    detail: `${v.dtype} · ${v.device === 'webgpu' ? 'GPU' : 'CPU'} · about ${v.sizeMB} MB`,
    note:
      v.key === 'light'
        ? 'Works on any device, including phones.'
        : 'Faster on a desktop GPU, closer to the original model.',
  }));

  return (
    <>
      <Layer id="play">
        {clip.status === 'ready' && <ModelSwitch storageKey={CONSENT_KEY} current={choice} options={gateOptions} />}
        {clip.status !== 'ready' ? (
          <ModelGate
            intro={
              <>
                <span className="label accent">This plate runs CLIP on your device</span>
                <p style={{ marginTop: '0.4rem' }}>
                  Nothing you add here is uploaded. The model downloads once from the Hugging Face CDN and is cached by
                  your browser for later visits. Pick a variant:
                </p>
              </>
            }
            options={gateOptions}
            storageKey={CONSENT_KEY}
            choice={choice}
            onChoose={(k) => setChoice(k as ClipVariant['key'])}
            onStart={start}
            status={clip.status}
            progress={clip.progress}
            error={clip.error}
            checking={!device}
          />
        ) : (
          <div className="es-grid">
            <div style={{ display: 'grid', gap: '0.8rem' }}>
              <div className="es-map">
                {map ? (
                  <EmbeddingMap map={map} active={active} ranked={ranked} selected={selectedItem?.id} onSelect={setSelected} />
                ) : (
                  <div className="es-empty">Embedding the sample images…</div>
                )}
              </div>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <span className="label" style={{ flex: 1, minWidth: '16rem' }}>
                  {closeGap
                    ? 'Gap closed: each modality is centred on its own mean, so words now sit among the photos they describe.'
                    : 'Images are photos, blue points are words. Both live in the same 512-dimensional space, flattened here to two axes.'}
                </span>
                <button type="button" className="btn ghost" aria-pressed={closeGap} onClick={() => setCloseGap((v) => !v)}>
                  {closeGap ? 'Show the gap' : 'Close the gap'}
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gap: '1rem' }}>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  runQuery(queryText);
                }}
              >
                <input
                  className="field"
                  style={{ flex: 1, minWidth: 0 }}
                  placeholder="Describe something to find…"
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  aria-label="Text query"
                />
                <button className="btn" disabled={busy || !queryText.trim()}>
                  Place
                </button>
              </form>
              <div className="chips">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="chip" type="button" onClick={() => runQuery(s)} disabled={busy}>
                    {s}
                  </button>
                ))}
              </div>

              {active && (
                <div className="panel">
                  <span className="label accent">Nearest to “{active.text}”</span>
                  <ol className="ranked" style={{ marginTop: '0.7rem' }}>
                    {ranked.slice(0, 5).map(({ item, score }) => {
                      const lo = ranked[ranked.length - 1].score;
                      const hi = ranked[0].score;
                      return (
                        <li key={item.id}>
                          <img src={item.url} alt="" />
                          <div>
                            <div className="small">{item.name}</div>
                            <div className="bar">
                              <i style={{ width: `${hi > lo ? 15 + (85 * (score - lo)) / (hi - lo) : 100}%` }} />
                            </div>
                          </div>
                          <span className="mono small">{score.toFixed(3)}</span>
                        </li>
                      );
                    })}
                  </ol>
                  <p className="small muted" style={{ margin: '0.8rem 0 0' }}>
                    Scores are cosine similarities. Notice how small they are, and how close together: around 0.2 to 0.3
                    is a strong match between a sentence and a photo.
                  </p>
                </div>
              )}

              <Dropzone onFiles={addFiles} />
              <p className="small muted" style={{ margin: 0 }}>
                {clip.variant?.device === 'webgpu' ? 'Running on your GPU' : 'Running on your CPU'} ({clip.variant?.dtype}
                ). {embedded.length} images embedded{busy ? ', working…' : '.'}
              </p>
            </div>
          </div>
        )}
      </Layer>

      <Layer id="inside">
        <div className="prose">
          <p>
            CLIP is two networks trained side by side: one reads images, one reads text. Training pulled 400 million
            matching photo and caption pairs together and pushed mismatched ones apart. What comes out of each tower is a
            list of 512 numbers, normalised to length one, so comparing a sentence with a photo is a single dot product.
          </p>
        </div>
        {clip.status === 'ready' && (
          <div style={{ display: 'grid', gap: '1.4rem', marginTop: '1.2rem' }}>
            {gap && (
              <div>
                <span className="label accent">The modality gap, measured on your page</span>
                <div className="stats" style={{ marginTop: '0.6rem' }}>
                  <div className="stat">
                    <b>{gap.ii.toFixed(2)}</b>
                    <span className="label">image to image</span>
                  </div>
                  <div className="stat">
                    <b>{gap.tt.toFixed(2)}</b>
                    <span className="label">text to text</span>
                  </div>
                  <div className="stat">
                    <b>{gap.it.toFixed(2)}</b>
                    <span className="label">image to text</span>
                  </div>
                  {map && (
                    <div className="stat">
                      <b>{pct(map.explained[0] + map.explained[1])}</b>
                      <span className="label">variance the map shows</span>
                    </div>
                  )}
                </div>
                <p className="small muted prose" style={{ marginTop: '0.7rem' }}>
                  Images resemble other images far more than they resemble any sentence, even a sentence that describes
                  them perfectly. That is why words and photos form two separate clouds on the map. Retrieval still works
                  because only the ranking matters, not the absolute distance.
                </p>
              </div>
            )}

            {selectedItem?.vec && (
              <div>
                <span className="label accent">The 512 numbers behind “{selectedItem.name}”</span>
                <Barcode vec={selectedItem.vec} />
                <p className="small muted prose" style={{ marginTop: '0.5rem' }}>
                  Blue is positive, ink is negative. No single number means “dome” or “Gothic”: meaning is spread across
                  all of them. Click any photo on the map to see its vector.
                </p>
              </div>
            )}

            <div>
              <span className="label accent">What ran, and how fast</span>
              <dl className="stats" style={{ marginTop: '0.6rem' }}>
                <div className="stat">
                  <b>{clip.variant?.dtype}</b>
                  <span className="label">weights · {clip.variant?.device}</span>
                </div>
                <div className="stat">
                  <b>{clip.timings.loadMs ? `${(clip.timings.loadMs / 1000).toFixed(1)} s` : 'n/a'}</b>
                  <span className="label">model start</span>
                </div>
                <div className="stat">
                  <b>{clip.timings.imageMs ? `${Math.round(clip.timings.imageMs)} ms` : 'n/a'}</b>
                  <span className="label">per image</span>
                </div>
                <div className="stat">
                  <b>{clip.timings.textMs ? `${Math.round(clip.timings.textMs)} ms` : 'n/a'}</b>
                  <span className="label">per text batch</span>
                </div>
              </dl>
              <p className="small muted prose" style={{ marginTop: '0.7rem' }}>
                The light variant stores each weight as an 8-bit integer instead of a 16 or 32-bit float. It downloads
                half as much and runs on any CPU, at a small cost in accuracy. Model: <span className="mono">{MODEL_ID}</span>.
              </p>
            </div>
          </div>
        )}
      </Layer>

      <Layer id="lineage">
        <Lineage />
      </Layer>

      <Layer id="measure">
        <div className="prose">
          <p>
            Zero-shot classification: CLIP has never been trained on these style names. It turns each name into a
            sentence, embeds it, and picks the sentence closest to the photo. Change the labels or the sentence template
            and watch accuracy move. Then ask the harder question: when it says 90%, is it right 90% of the time?
          </p>
        </div>
        {clip.status === 'ready' && (
          <div style={{ display: 'grid', gap: '1.2rem', marginTop: '1rem' }}>
            <form
              className="panel"
              style={{ display: 'grid', gap: '0.7rem' }}
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                await embedLabels(labelsRaw, template);
                setBusy(false);
              }}
            >
              <label className="label" htmlFor="labels">
                Labels, comma separated
              </label>
              <textarea id="labels" className="field" rows={2} value={labelsRaw} onChange={(e) => setLabelsRaw(e.target.value)} />
              <label className="label" htmlFor="template">
                Sentence template ({'{}'} is replaced by each label)
              </label>
              <input id="template" className="field" value={template} onChange={(e) => setTemplate(e.target.value)} />
              <div className="row">
                <button className="btn" disabled={busy}>
                  Re-embed labels
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    setLabelsRaw(DEFAULT_LABELS);
                    setTemplate(DEFAULT_TEMPLATE);
                  }}
                >
                  Reset
                </button>
              </div>
            </form>

            <div className="stats">
              <div className="stat">
                <b>{Number.isNaN(accuracy) ? 'n/a' : pct(accuracy)}</b>
                <span className="label">accuracy · {scored.length} judged</span>
              </div>
              <div className="stat">
                <b>{Number.isNaN(confidence) ? 'n/a' : pct(confidence)}</b>
                <span className="label">mean confidence</span>
              </div>
              <div className="stat">
                <b className={confidence - accuracy > 0.05 ? 'bad' : confidence - accuracy < -0.05 ? '' : 'ok'}>
                  {Number.isNaN(accuracy) ? 'n/a' : `${confidence - accuracy >= 0 ? '+' : ''}${((confidence - accuracy) * 100).toFixed(1)}`}
                </b>
                <span className="label">over-confidence, points</span>
              </div>
            </div>

            <div className="panel" style={{ display: 'grid', gap: '0.5rem' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <label className="label accent" htmlFor="temp">
                  Temperature T = {T.toFixed(2)}
                </label>
                <div className="row">
                  <button type="button" className="btn ghost" onClick={fitTemperature}>
                    Fit T on samples
                  </button>
                  <button type="button" className="btn ghost" onClick={() => setT(1)}>
                    T = 1
                  </button>
                </div>
              </div>
              <input id="temp" type="range" min={0.1} max={5} step={0.05} value={T} onChange={(e) => setT(Number(e.target.value))} />
              <p className="small muted" style={{ margin: 0 }}>
                Dividing the scores by T before the softmax never changes which label wins, so accuracy stays put. It only
                changes how sure the model sounds. Fitting T to labelled data is called temperature scaling (Guo et al.,
                2017). Seven images are far too few to calibrate a real system; this shows the mechanism.
              </p>
            </div>

            <table className="zs-table">
              <thead>
                <tr>
                  <th />
                  <th>Image</th>
                  <th>Predicted</th>
                  <th>Confidence</th>
                  <th>Truth</th>
                </tr>
              </thead>
              <tbody>
                {zeroShot.map(({ it, predicted, confidence: c, correct }) => (
                  <tr key={it.id}>
                    <td>
                      <img src={it.url} alt="" />
                    </td>
                    <td>{it.name}</td>
                    <td className={correct === undefined ? '' : correct ? 'ok' : 'bad'}>{predicted}</td>
                    <td className="mono">{pct(c)}</td>
                    <td>
                      {it.truth ?? (
                        <span className="row" style={{ gap: '0.3rem' }}>
                          <button
                            type="button"
                            className="chip"
                            aria-pressed={it.verdict === true}
                            onClick={() => setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, verdict: true } : x)))}
                          >
                            right
                          </button>
                          <button
                            type="button"
                            className="chip"
                            aria-pressed={it.verdict === false}
                            onClick={() => setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, verdict: false } : x)))}
                          >
                            wrong
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {clip.status !== 'ready' && <p className="muted small">Load the model in Play to run the measurement.</p>}
      </Layer>
    </>
  );
}

// ---------------------------------------------------------------- pieces

type MapData = {
  W: number;
  H: number;
  images: { it: Item; x: number; y: number }[];
  texts: { t: { id: string; text: string; kind: 'label' | 'query' }; x: number; y: number }[];
};

function EmbeddingMap(props: {
  map: MapData;
  active: Query | null;
  ranked: { item: Item; score: number }[];
  selected?: string;
  onSelect: (id: string) => void;
}) {
  const { map, active, ranked, selected, onSelect } = props;
  const R = 18;
  const top = new Set(ranked.slice(0, 3).map((r) => r.item.id));
  const activePt = active ? map.texts.find((t) => t.t.id === active.id) : undefined;
  return (
    <svg viewBox={`0 0 ${map.W} ${map.H}`} role="img" aria-label="Two-dimensional map of image and text embeddings">
      {[0.25, 0.5, 0.75].map((f) => (
        <g key={f}>
          <line className="grid" x1={map.W * f} x2={map.W * f} y1={0} y2={map.H} />
          <line className="grid" y1={map.H * f} y2={map.H * f} x1={0} x2={map.W} />
        </g>
      ))}
      <line className="axis" x1={map.W / 2} x2={map.W / 2} y1={8} y2={map.H - 8} />
      <line className="axis" y1={map.H / 2} y2={map.H / 2} x1={8} x2={map.W - 8} />
      <text x={map.W - 10} y={map.H / 2 - 6} textAnchor="end" className="text-label" style={{ fill: 'var(--ink-muted)' }}>
        PC 1
      </text>
      <text x={map.W / 2 + 6} y={16} className="text-label" style={{ fill: 'var(--ink-muted)' }}>
        PC 2
      </text>

      {activePt &&
        map.images
          .filter((p) => top.has(p.it.id))
          .map((p) => <line key={p.it.id} className="link" x1={activePt.x} y1={activePt.y} x2={p.x} y2={p.y} />)}

      {map.images.map(({ it, x, y }) => (
        <g key={it.id} style={{ cursor: 'pointer' }} onClick={() => onSelect(it.id)}>
          <clipPath id={`clip-${it.id}`}>
            <circle cx={x} cy={y} r={R} />
          </clipPath>
          <image
            href={it.url}
            x={x - R}
            y={y - R}
            width={R * 2}
            height={R * 2}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#clip-${it.id})`}
          />
          <circle cx={x} cy={y} r={R} className={`thumb-ring ${top.has(it.id) || selected === it.id ? 'hot' : ''}`} />
          <title>{it.name}</title>
        </g>
      ))}

      {map.texts.map(({ t, x, y }) => (
        <g key={t.id}>
          {t.kind === 'query' ? (
            <rect x={x - 5} y={y - 5} width={10} height={10} className="text-pt" transform={`rotate(45 ${x} ${y})`} />
          ) : (
            <circle cx={x} cy={y} r={3.5} className="text-pt" />
          )}
          <text x={x + 8} y={y + 4} className="text-label" style={t.kind === 'query' ? { fontWeight: 600 } : undefined}>
            {t.text}
          </text>
        </g>
      ))}
    </svg>
  );
}

function Barcode({ vec }: { vec: Vec }) {
  const max = Math.max(...Array.from(vec, Math.abs)) || 1;
  return (
    <svg viewBox={`0 0 ${vec.length} 40`} preserveAspectRatio="none" style={{ width: '100%', height: 56, display: 'block', marginTop: '0.6rem' }}>
      {Array.from(vec, (v, i) => (
        <rect
          key={i}
          x={i}
          y={0}
          width={1}
          height={40}
          fill={v >= 0 ? 'var(--accent)' : 'var(--ink)'}
          opacity={Math.min(1, Math.abs(v) / max) ** 0.7}
        />
      ))}
    </svg>
  );
}

function Lineage() {
  const steps: TimelineStep[] = [
    {
      year: '2017',
      title: 'On Calibration of Modern Neural Networks',
      body: 'Guo et al. show deep networks are systematically over-confident, and that one learned temperature fixes much of it.',
      href: 'https://arxiv.org/abs/1706.04599',
    },
    {
      year: '2021',
      title: 'CLIP: Learning Transferable Visual Models From Natural Language Supervision',
      body: 'Radford et al. train an image tower and a text tower contrastively on 400M web pairs. Zero-shot classification becomes a sentence lookup.',
      href: 'https://arxiv.org/abs/2103.00020',
    },
    {
      year: '2021',
      title: 'ALIGN: Scaling Up Visual and Vision-Language Representation Learning With Noisy Text Supervision',
      body: 'Jia et al. show the same recipe survives a billion noisy alt-text pairs with almost no cleaning.',
      href: 'https://arxiv.org/abs/2102.05918',
    },
    {
      year: '2022',
      title: 'LiT: Zero-Shot Transfer with Locked-image text Tuning',
      body: 'Zhai et al. freeze a strong pretrained image tower and train only the text side, which turns out to work better.',
      href: 'https://arxiv.org/abs/2111.07991',
    },
    {
      year: '2022',
      title: 'Mind the Gap: Understanding the Modality Gap in Multi-modal Contrastive Representation Learning',
      body: 'Liang et al. explain the two clouds on the map above: images and text occupy separate cones of the shared space.',
      href: 'https://arxiv.org/abs/2203.02053',
    },
    {
      year: '2023',
      title: 'SigLIP: Sigmoid Loss for Language Image Pre-Training',
      body: 'Zhai et al. replace the batch-wide softmax with an independent sigmoid per pair: simpler to scale, better at small batch sizes.',
      href: 'https://arxiv.org/abs/2303.15343',
    },
    {
      year: '2025',
      title: 'SigLIP 2',
      body: 'Tschannen et al. add captioning, self-distillation and dense features, improving localisation and multilingual retrieval.',
      href: 'https://arxiv.org/abs/2502.14786',
    },
    {
      year: '2026',
      title: 'Field note: adapting CLIP to architecture',
      body: 'Fine-tuning OpenCLIP ViT-B/32 on 25 architectural styles with a two-stage curriculum and hard negatives raised accuracy from 61.4% to 87.4%; temperature scaling cut calibration error (ECE) from 0.094 to 0.056.',
      mine: true,
    },
  ];
  return <Timeline steps={steps} />;
}
