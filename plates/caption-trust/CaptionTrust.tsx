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
import { MODEL_ID as CLIP_ID, type ClipVariant } from '@/plates/embedding-space/protocol';
import { useClip } from '@/plates/embedding-space/useClip';
import { VLM_ID, vlmVariantsFor, type VlmRequest, type VlmResponse, type VlmVariant } from './protocol';

// ---------------------------------------------------------------- types

interface Photo {
  id: string;
  name: string;
  url: string;
}

type Answer = Extract<VlmResponse, { type: 'answer' }>;

interface Claim {
  text: string;
  /** CLIP similarity of the photo to "a photo of {claim}". */
  score: number;
  /** Standard deviations above the decoy objects' mean similarity. */
  z: number;
}

interface Reading {
  caption: Answer;
  claims: Claim[];
}

interface Judgement {
  photoId: string;
  object: string;
  truth: boolean;
  vlm: boolean;
  clipZ: number;
}

const CONSENT_KEY = 'lab:vlm:variant';
const CLIP_LIGHT: ClipVariant = { key: 'light', device: 'wasm', dtype: 'q8', sizeMB: 147 };
/** Everyday objects very unlikely to be in an architecture photo: the null distribution for CLIP. */
const DECOYS = [
  'a giraffe', 'a toothbrush', 'a surfboard', 'a pizza', 'a laptop', 'a horse', 'a bicycle', 'an umbrella',
  'a teddy bear', 'a microwave', 'a tennis racket', 'a banana', 'a cat', 'a keyboard', 'a fire hydrant', 'a cake',
];
/** Objects vision-language models often claim by habit (POPE's "popular" setting). */
const POPULAR = ['person', 'car', 'tree', 'sky'];
const SUPPORTED = 2;
const WEAK = 1;

// ---------------------------------------------------------------- helpers

/**
 * Object words a caption can claim, singular form first. SmolVLM ignores "answer with a list"
 * instructions, so claims are read straight out of its caption instead.
 */
const VOCAB: [string, ...string[]][] = [
  ['building', 'buildings'], ['window', 'windows'], ['door', 'doors', 'doorway'], ['balcony', 'balconies'],
  ['roof', 'roofs'], ['dome', 'domes'], ['tower', 'towers', 'spire', 'spires'], ['column', 'columns', 'pillar', 'pillars'],
  ['arch', 'arches'], ['wall', 'walls'], ['facade', 'facades'], ['stairs', 'staircase', 'steps'], ['railing', 'railings'],
  ['statue', 'statues', 'sculpture'], ['clock'], ['chimney', 'chimneys'], ['cross'], ['church'], ['house', 'houses'],
  ['sky'], ['cloud', 'clouds'], ['tree', 'trees'], ['plant', 'plants'], ['flower', 'flowers'], ['grass'],
  ['mountain', 'mountains'], ['water'], ['person', 'people', 'man', 'woman', 'men', 'women'], ['car', 'cars'],
  ['bicycle', 'bicycles'], ['flag', 'flags'], ['light', 'lights', 'lamp', 'lamps'], ['pole', 'poles'],
  ['board', 'boards', 'sign', 'signs', 'signboard'], ['fence', 'fences'], ['street', 'road'], ['bird', 'birds'],
  ['boat', 'boats'], ['bridge'], ['umbrella', 'umbrellas'], ['bench', 'benches'], ['text'],
];
const FORMS = new Map(VOCAB.flatMap(([head, ...rest]) => [head, ...rest].map((f) => [f, head] as const)));

/** Object words in the caption, as [form found, canonical object], in order of first mention. */
function claimsIn(caption: string): { form: string; object: string }[] {
  const found = new Map<string, string>();
  for (const w of caption.toLowerCase().match(/[a-z]+/g) ?? []) {
    const head = FORMS.get(w);
    if (head && !found.has(head)) found.set(head, w);
  }
  return [...found.entries()].slice(0, 8).map(([object, form]) => ({ form, object }));
}

const article = (w: string) => (/^[aeiou]/.test(w) ? `an ${w}` : `a ${w}`);
const strip = (w: string) => w.replace(/^(a|an)\s+/, '');

function verdict(z: number) {
  return z >= SUPPORTED ? 'supported' : z >= WEAK ? 'weak' : 'not visible';
}

// ---------------------------------------------------------------- component

export default function CaptionTrust() {
  const device = useDevice();
  const variants = useMemo(() => (device ? vlmVariantsFor(device.webgpu, device.shaderF16) : []), [device]);
  const [choice, setChoice] = useState<VlmVariant['key'] | null>(null);
  const [stream, setStream] = useState('');
  const factory = useCallback(() => new Worker(new URL('./vlm.worker.ts', import.meta.url), { type: 'module' }), []);
  const vlm = useModelWorker<VlmRequest, VlmResponse>(factory, (m) => {
    if (m.type === 'token') setStream(m.text);
  });
  const clip = useClip();

  const status =
    vlm.status === 'error' || clip.status === 'error'
      ? 'error'
      : vlm.status === 'ready' && clip.status === 'ready'
        ? 'ready'
        : vlm.status === 'idle' && clip.status === 'idle'
          ? 'idle'
          : 'loading';
  const progress = {
    loaded: vlm.progress.loaded + clip.progress.loaded,
    total: vlm.progress.total + clip.progress.total,
  };

  const [photos, setPhotos] = useState<Photo[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [readings, setReadings] = useState<Record<string, Reading>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [qa, setQa] = useState<{ q: string; a: Answer } | null>(null);
  const decoyVecs = useRef<Vec[] | null>(null);
  const imageVecs = useRef(new Map<string, Vec>());

  const [probe, setProbe] = useState<{ photoId: string; objects: string[]; truth: Record<string, boolean | undefined> } | null>(null);
  const [judgements, setJudgements] = useState<Judgement[]>([]);
  const [lastAnswer, setLastAnswer] = useState<Answer | null>(null);

  const current = photos.find((p) => p.id === currentId) ?? null;
  const reading = currentId ? readings[currentId] : undefined;

  // ---- consent

  useEffect(() => {
    if (!device || !variants.length || choice) return;
    const saved = localStorage.getItem(CONSENT_KEY) as VlmVariant['key'] | null;
    setChoice(variants.some((v) => v.key === saved) ? saved : 'light');
  }, [device, variants, choice]);

  const begin = useCallback(
    (v: VlmVariant) => {
      vlm.load({ type: 'load', variant: v });
      clip.load(CLIP_LIGHT);
    },
    [vlm, clip],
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

  // ---- model calls

  const ask = useCallback(
    async (p: Photo, prompt: string, maxTokens: number) => {
      setStream('');
      const a = await vlm.request<Answer>({ type: 'ask', url: new URL(p.url, location.href).href, prompt, maxTokens });
      setLastAnswer(a);
      return a;
    },
    [vlm],
  );

  const imageVec = useCallback(
    async (p: Photo) => {
      const hit = imageVecs.current.get(p.id);
      if (hit) return hit;
      const v = normalize(await clip.embedImage(new URL(p.url, location.href).href));
      imageVecs.current.set(p.id, v);
      return v;
    },
    [clip],
  );

  /** Score objects against the photo, relative to the decoy objects' similarity. */
  const score = useCallback(
    async (p: Photo, objects: string[]): Promise<Claim[]> => {
      const img = await imageVec(p);
      decoyVecs.current ??= (await clip.embedTexts(DECOYS.map((d) => `a photo of ${d}`))).map(normalize);
      const base = decoyVecs.current.map((d) => dot(img, d));
      const mu = mean(base);
      const sd = Math.sqrt(mean(base.map((b) => (b - mu) ** 2))) || 1e-3;
      const vecs = objects.length ? (await clip.embedTexts(objects.map((o) => `a photo of ${article(strip(o))}`))).map(normalize) : [];
      return objects.map((text, i) => {
        const s = dot(img, vecs[i]);
        return { text, score: s, z: (s - mu) / sd };
      });
    },
    [clip, imageVec],
  );

  const read = useCallback(
    async (p: Photo) => {
      setCurrentId(p.id);
      setQa(null);
      setProbe(null);
      setError(null);
      if (readings[p.id]) return;
      try {
        setBusy('Looking at the photo and writing a caption…');
        const caption = await ask(p, 'Describe this image in one or two sentences.', 60);
        setBusy('Checking each claim with CLIP…');
        const claims = await score(p, claimsIn(caption.text).map((c) => c.object));
        setReadings((r) => ({ ...r, [p.id]: { caption, claims } }));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
        setStream('');
      }
    },
    [ask, score, readings],
  );

  const seeded = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || seeded.current) return;
    seeded.current = true;
    const items = SAMPLES.map((s) => ({ id: `s-${s.file}`, name: s.name, url: sampleUrl(s) }));
    setPhotos(items);
    read(items[1] ?? items[0]);
  }, [status, read]);

  const addFiles = async (files: FileList) => {
    const picked = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 6);
    const fresh: Photo[] = [];
    for (const [i, f] of picked.entries()) {
      const { url } = await fitImage(f, 768);
      fresh.push({ id: `u-${Date.now()}-${i}`, name: f.name.replace(/\.[^.]+$/, ''), url });
    }
    if (!fresh.length) return;
    setPhotos((ps) => [...ps, ...fresh]);
    read(fresh[0]);
  };

  const askOwn = async () => {
    if (!current || !question.trim() || busy) return;
    setBusy('Thinking…');
    try {
      const a = await ask(current, question.trim(), 60);
      setQa({ q: question.trim(), a });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      setStream('');
    }
  };

  // ---- measure: a small POPE

  const buildProbe = () => {
    if (!current || !reading) return;
    const claimed = reading.claims.slice(0, 4).map((c) => strip(c.text));
    const pool = DECOYS.map(strip).filter((d) => !claimed.includes(d));
    const decoys = [...pool].sort(() => Math.random() - 0.5).slice(0, 3);
    const popular = POPULAR.filter((p) => !claimed.includes(p)).slice(0, 2);
    const objects = [...claimed, ...popular, ...decoys].sort(() => Math.random() - 0.5);
    setProbe({ photoId: current.id, objects, truth: {} });
  };

  const runProbe = async () => {
    if (!probe || !current) return;
    setBusy('Asking yes-or-no questions…');
    try {
      const zs = await score(current, probe.objects);
      const rows: Judgement[] = [];
      for (const [i, object] of probe.objects.entries()) {
        const a = await ask(current, `Is there ${article(object)} in this image? Answer yes or no.`, 3);
        rows.push({ photoId: current.id, object, truth: probe.truth[object]!, vlm: /^\s*yes/i.test(a.text), clipZ: zs[i].z });
      }
      setJudgements((js) => [...js.filter((j) => j.photoId !== current.id), ...rows]);
      setProbe(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      setStream('');
    }
  };

  const metrics = useMemo(() => {
    if (!judgements.length) return null;
    const of = (pred: (j: Judgement) => boolean) => {
      const tp = judgements.filter((j) => pred(j) && j.truth).length;
      const fp = judgements.filter((j) => pred(j) && !j.truth).length;
      const fn = judgements.filter((j) => !pred(j) && j.truth).length;
      const tn = judgements.filter((j) => !pred(j) && !j.truth).length;
      const precision = tp + fp ? tp / (tp + fp) : NaN;
      const recall = tp + fn ? tp / (tp + fn) : NaN;
      return {
        accuracy: (tp + tn) / judgements.length,
        precision,
        recall,
        yes: (tp + fp) / judgements.length,
        hallucinated: fp,
      };
    };
    return { vlm: of((j) => j.vlm), clip: of((j) => j.clipZ >= SUPPORTED), n: judgements.length };
  }, [judgements]);

  const fmt = (x: number) => (Number.isNaN(x) ? 'n/a' : `${Math.round(x * 100)}%`);
  const probeReady = probe && probe.objects.every((o) => probe.truth[o] !== undefined);

  // ---------------------------------------------------------------- render

  const gateOptions: GateOption[] = variants.map((v) => ({
    key: v.key,
    title: v.key === 'light' ? 'Light' : 'GPU',
    detail: `${v.key === 'light' ? 'q4' : 'fp16'} · ${v.device === 'webgpu' ? 'GPU' : 'CPU'} · about ${v.sizeMB + CLIP_LIGHT.sizeMB} MB`,
    note:
      v.key === 'light'
        ? 'Any device. Writes a few words per second on a CPU.'
        : 'Desktop GPU. Faster, but some GPUs refuse parts of the model.',
  }));

  return (
    <>
      <Layer id="play">
        {status === 'ready' && <ModelSwitch storageKey={CONSENT_KEY} current={choice} options={gateOptions} />}
        {status !== 'ready' ? (
          <ModelGate
            intro={
              <>
                <span className="label accent">This plate runs a vision-language model on your device</span>
                <p style={{ marginTop: '0.4rem' }}>
                  SmolVLM-256M looks at a photo and writes about it, one token at a time. CLIP, a different model, then
                  checks each thing it claims to see. Both download once from the Hugging Face CDN; your photos stay
                  on your device. The total includes CLIP (147 MB), already cached if you used Plate 01&apos;s light
                  variant.
                </p>
              </>
            }
            options={gateOptions}
            storageKey={CONSENT_KEY}
            choice={choice}
            onChoose={(k) => setChoice(k as VlmVariant['key'])}
            onStart={start}
            status={status}
            progress={progress}
            error={vlm.error ?? clip.error}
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
                  onClick={() => read(p)}
                  disabled={!!busy}
                  title={p.name}
                />
              ))}
            </div>
            <div className="d3-grid">
              <div>{current && <img src={current.url} alt={current.name} className="ct-photo" />}</div>
              <div style={{ display: 'grid', gap: '0.9rem', alignContent: 'start' }}>
                <div className="panel" style={{ display: 'grid', gap: '0.4rem' }}>
                  <span className="label accent">SmolVLM says</span>
                  <p className="ct-caption">
                    {reading ? <Highlighted text={reading.caption.text} claims={reading.claims} /> : stream || (busy ? '…' : '')}
                    {!reading && busy && <span className="ct-cursor" />}
                  </p>
                  {busy && <span className="label">{busy}</span>}
                  {error && <span className="small bad">{error}</span>}
                </div>
                {reading && (
                  <div className="panel" style={{ display: 'grid', gap: '0.6rem' }}>
                    <span className="label accent">Each thing it claims to see, checked by CLIP</span>
                    {reading.claims.length ? (
                      <ul className="ct-claims">
                        {reading.claims.map((c) => (
                          <li key={c.text}>
                            <span>{c.text}</span>
                            <span className="bar">
                              <i style={{ width: `${Math.max(4, Math.min(100, (c.z / 4) * 100))}%` }} className={c.z < WEAK ? 'low' : undefined} />
                            </span>
                            <span className={`ct-verdict ${verdict(c.z).replace(' ', '-')}`}>{verdict(c.z)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="small muted">The caption names no objects from the checker&apos;s vocabulary.</span>
                    )}
                    <span className="small muted">
                      Every object word in the caption is checked. A claim is supported when CLIP finds it at least {SUPPORTED}{' '}
                      standard deviations more similar to the photo than {DECOYS.length} unrelated objects.
                    </span>
                  </div>
                )}
                {reading && (
                  <form
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      askOwn();
                    }}
                  >
                    <input
                      className="field"
                      style={{ flex: 1, minWidth: 0 }}
                      placeholder="Ask it anything about this photo…"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      aria-label="Your question"
                    />
                    <button className="btn" disabled={!!busy || !question.trim()}>
                      Ask
                    </button>
                  </form>
                )}
                {(qa || (busy === 'Thinking…' && stream)) && (
                  <div className="panel small">
                    <span className="label accent">{qa?.q ?? question}</span>
                    <p style={{ margin: '0.4rem 0 0' }}>{qa?.a.text ?? stream}</p>
                  </div>
                )}
                <Dropzone onFiles={addFiles} />
              </div>
            </div>
          </div>
        )}
      </Layer>

      <Layer id="inside">
        <div className="prose">
          <p>
            A vision-language model is two models glued together. A vision encoder (here a small SigLIP) cuts the photo
            into patches and turns them into vectors; a pixel-shuffle step squeezes those into a short row of image
            tokens; a language model (SmolLM2, 135 million parameters) reads the image tokens as if they were words and
            continues the text. It never sees pixels while writing, only those tokens.
          </p>
          <p>
            That is where hallucination comes from. The language model is trained to write fluent, likely text, and
            “a facade with windows and a door” is likely even when the photo shows only a cornice. CLIP is a useful
            second opinion because it was trained differently: it only scores how well a phrase matches the whole
            image, it never writes, so it has no habit of completing a sentence.
          </p>
        </div>
        {lastAnswer && (
          <div className="stats" style={{ marginTop: '1rem' }}>
            <div className="stat">
              <b>{lastAnswer.imageTokens || 'n/a'}</b>
              <span className="label">image tokens</span>
            </div>
            <div className="stat">
              <b>{lastAnswer.promptTokens}</b>
              <span className="label">prompt tokens in total</span>
            </div>
            <div className="stat">
              <b>{(lastAnswer.firstTokenMs / 1000).toFixed(1)} s</b>
              <span className="label">to the first word</span>
            </div>
            <div className="stat">
              <b>{(lastAnswer.newTokens / Math.max(0.001, (lastAnswer.ms - lastAnswer.firstTokenMs) / 1000)).toFixed(1)}</b>
              <span className="label">tokens per second after that</span>
            </div>
          </div>
        )}
        <p className="small muted" style={{ marginTop: '0.8rem' }}>
          Models: <span className="mono">{VLM_ID}</span> and <span className="mono">{CLIP_ID}</span>.
        </p>
      </Layer>

      <Layer id="lineage">
        <Timeline steps={LINEAGE} />
      </Layer>

      <Layer id="measure">
        <div className="prose">
          <p>
            A small version of POPE, the standard object-hallucination test: ask the model yes-or-no questions about
            objects that are in the photo and objects that are not, and count how often it says yes to things that are
            not there. You provide the ground truth. The same questions are also answered by the CLIP checker, so you
            can see whether an automatic second opinion would have caught the mistakes.
          </p>
        </div>
        {!reading ? (
          <p className="muted small">Let SmolVLM read a photo in Play first.</p>
        ) : (
          <div style={{ display: 'grid', gap: '1rem', marginTop: '1rem' }}>
            {!probe ? (
              <div className="row">
                <button type="button" className="btn" onClick={buildProbe} disabled={!!busy}>
                  Build questions for this photo
                </button>
                <span className="small muted">Its own claims, two habitual objects and three random ones, shuffled. About five seconds per question on a CPU.</span>
              </div>
            ) : (
              <div className="panel" style={{ display: 'grid', gap: '0.7rem' }}>
                <span className="label accent">Is each of these in the photo? You decide.</span>
                <ul className="ct-probe">
                  {probe.objects.map((o) => (
                    <li key={o}>
                      <span>{o}</span>
                      <span className="row" style={{ gap: '0.3rem' }}>
                        {([true, false] as const).map((v) => (
                          <button
                            key={String(v)}
                            type="button"
                            className="chip"
                            aria-pressed={probe.truth[o] === v}
                            onClick={() => setProbe({ ...probe, truth: { ...probe.truth, [o]: v } })}
                          >
                            {v ? 'present' : 'absent'}
                          </button>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="row">
                  <button type="button" className="btn" onClick={runProbe} disabled={!probeReady || !!busy}>
                    Ask SmolVLM
                  </button>
                  {busy && <span className="label">{busy}</span>}
                </div>
              </div>
            )}

            {metrics && (
              <>
                <table className="zs-table" style={{ maxWidth: 640 }}>
                  <thead>
                    <tr>
                      <th>Judge</th>
                      <th>Accuracy</th>
                      <th>Precision</th>
                      <th>Recall</th>
                      <th>Says yes</th>
                      <th>False yes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        ['SmolVLM, asked directly', metrics.vlm],
                        ['CLIP checker', metrics.clip],
                      ] as const
                    ).map(([name, m]) => (
                      <tr key={name}>
                        <td>{name}</td>
                        <td className="mono">{fmt(m.accuracy)}</td>
                        <td className="mono">{fmt(m.precision)}</td>
                        <td className="mono">{fmt(m.recall)}</td>
                        <td className="mono">{fmt(m.yes)}</td>
                        <td className="mono">{m.hallucinated}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="small muted" style={{ margin: 0 }}>
                  {metrics.n} questions so far, against your answers. “Says yes” is POPE&apos;s yes-ratio: a model that
                  answers yes far more often than objects are actually present is agreeing, not looking. “False yes” are
                  hallucinations. Test a few photos; a handful of questions is an anecdote, not a benchmark.
                </p>
                <table className="zs-table" style={{ maxWidth: 640 }}>
                  <thead>
                    <tr>
                      <th>Object</th>
                      <th>You</th>
                      <th>SmolVLM</th>
                      <th>CLIP z</th>
                    </tr>
                  </thead>
                  <tbody>
                    {judgements
                      .filter((j) => j.photoId === currentId)
                      .map((j) => (
                        <tr key={j.object}>
                          <td>{j.object}</td>
                          <td>{j.truth ? 'present' : 'absent'}</td>
                          <td className={j.vlm === j.truth ? 'ok' : 'bad'}>{j.vlm ? 'yes' : 'no'}</td>
                          <td className={j.clipZ >= SUPPORTED === j.truth ? 'ok mono' : 'bad mono'}>{j.clipZ.toFixed(1)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        )}
      </Layer>
    </>
  );
}

function Highlighted({ text, claims }: { text: string; claims: Claim[] }) {
  const byObject = new Map(claims.map((c) => [c.text, c]));
  return (
    <>
      {text.split(/([A-Za-z]+)/).map((part, i) => {
        const c = byObject.get(FORMS.get(part.toLowerCase()) ?? '');
        return c ? (
          <mark key={i} className={`ct-mark ${verdict(c.z).replace(' ', '-')}`} title={`${c.text}: ${verdict(c.z)} (z = ${c.z.toFixed(1)})`}>
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        );
      })}
    </>
  );
}

const LINEAGE: TimelineStep[] = [
  {
    year: '2014',
    title: 'Show and Tell: A Neural Image Caption Generator',
    body: 'Vinyals et al. feed a CNN image vector into an LSTM that writes a sentence. Captioning becomes a translation problem.',
    href: 'https://arxiv.org/abs/1411.4555',
  },
  {
    year: '2018',
    title: 'Object Hallucination in Image Captioning',
    body: 'Rohrbach et al. measure how often captioners mention objects that are not there (the CHAIR metric) and find that better language scores can mean more hallucination.',
    href: 'https://arxiv.org/abs/1809.02156',
  },
  {
    year: '2021',
    title: 'CLIP',
    body: 'Radford et al. train image and text towers to agree. Not a writer but a judge: the checker on this page.',
    href: 'https://arxiv.org/abs/2103.00020',
  },
  {
    year: '2023',
    title: 'BLIP-2',
    body: 'Li et al. connect a frozen image encoder to a frozen language model through a small bridge, making capable VLMs cheap to train.',
    href: 'https://arxiv.org/abs/2301.12597',
  },
  {
    year: '2023',
    title: 'LLaVA: Visual Instruction Tuning',
    body: 'Liu et al. project image features straight into an LLM’s input and fine-tune on instructions. The recipe most open VLMs still follow.',
    href: 'https://arxiv.org/abs/2304.08485',
  },
  {
    year: '2023',
    title: 'POPE: Evaluating Object Hallucination in Large Vision-Language Models',
    body: 'Li et al. replace free-form captions with yes-or-no questions about present and absent objects, exposing a strong bias towards “yes”. Measure runs a small version.',
    href: 'https://arxiv.org/abs/2305.10355',
  },
  {
    year: '2025',
    title: 'SmolVLM',
    body: 'Marafioti et al. shrink the whole stack to 256 million parameters with aggressive pixel shuffling, small enough to run in a browser tab.',
    href: 'https://arxiv.org/abs/2504.05299',
  },
  {
    year: '2026',
    title: 'Field note: automatic tag validation',
    body: 'VisQuery v1, an architecture search engine, accepted a VLM’s style tags only when three independent signals agreed: the VLM’s own confidence, CLIP agreement with the tag, and the tags of visually similar images. Disagreement quarantined the tag and triggered one self-correction pass.',
    mine: true,
  },
];
