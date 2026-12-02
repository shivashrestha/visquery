'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, hasApi } from '@/lib/api';
import { useDevice } from '@/components/DeviceCard';
import ModelGate, { type GateOption } from '@/components/ModelGate';
import ModelSwitch from '@/components/ModelSwitch';
import { Layer } from '@/components/PlateLayout';
import Timeline, { type TimelineStep } from '@/components/Timeline';
import { useModelWorker } from '@/lib/useModelWorker';
import { dot, mean, pca2, type Vec } from '@/lib/vec';
import {
  EMBED_ID,
  radarVariantsFor,
  type Paper,
  type RadarRequest,
  type RadarResponse,
  type RadarSnapshot,
  type RadarVariant,
} from './protocol';
import { bm25, clusterNames, kmeans, rankOf, tokens } from './text';

type Embedded = Extract<RadarResponse, { type: 'embedded' }>;

const CONSENT_KEY = 'lab:radar:variant';
const K = 8;

function rows(e: Embedded): Vec[] {
  return Array.from({ length: e.vectors.length / e.dim }, (_, i) => e.vectors.slice(i * e.dim, (i + 1) * e.dim));
}

export default function ResearchRadar() {
  const device = useDevice();
  const variants = useMemo(() => (device ? radarVariantsFor(device.webgpu, device.shaderF16) : []), [device]);
  const [choice, setChoice] = useState<RadarVariant['key'] | null>(null);
  const [embedProgress, setEmbedProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const labelRef = useRef('');
  const factory = useCallback(() => new Worker(new URL('./radar.worker.ts', import.meta.url), { type: 'module' }), []);
  const model = useModelWorker<RadarRequest, RadarResponse>(factory, (m) => {
    if (m.type === 'embedProgress') setEmbedProgress({ done: m.done, total: m.total, label: labelRef.current });
  });
  const { request } = model;

  const [snapshot, setSnapshot] = useState<(RadarSnapshot & { source?: 'live' | 'snapshot' }) | null>(null);
  const [abs, setAbs] = useState<{ vecs: Vec[]; ms: number } | null>(null);
  const [titles, setTitles] = useState<Vec[] | null>(null);
  const [selectedCluster, setSelectedCluster] = useState<number | null>(null);
  const [selectedPaper, setSelectedPaper] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ i: number; s: number }[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    // The live feed (refreshed daily by the API); the bundled snapshot if there is no API or it fails.
    const get = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    (hasApi ? api<RadarSnapshot & { source?: 'live' | 'snapshot' }>('/radar', { timeoutMs: 20_000 }) : Promise.reject(new Error('no API')))
      .catch(() => get('/radar/papers.json'))
      .then(setSnapshot)
      .catch(() => setSnapshot(null));
  }, []);

  // ---- consent

  useEffect(() => {
    if (!device || !variants.length || choice) return;
    const saved = localStorage.getItem(CONSENT_KEY) as RadarVariant['key'] | null;
    setChoice(variants.some((v) => v.key === saved) ? saved : 'light');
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

  // ---- embed the snapshot once the model is ready

  const embedding = useRef(false);
  useEffect(() => {
    if (model.status !== 'ready' || !snapshot || embedding.current) return;
    embedding.current = true;
    (async () => {
      labelRef.current = 'abstracts';
      const a = await request<Embedded>({ type: 'embed', texts: snapshot.papers.map((p) => p.abstract) });
      setAbs({ vecs: rows(a), ms: a.ms });
      labelRef.current = 'titles';
      const t = await request<Embedded>({ type: 'embed', texts: snapshot.papers.map((p) => p.title), batch: 32 });
      setTitles(rows(t));
      setEmbedProgress(null);
    })();
  }, [model.status, snapshot, request]);

  // ---- derived views

  const docs = useMemo(() => snapshot?.papers.map((p) => tokens(`${p.title} ${p.abstract}`)) ?? [], [snapshot]);

  const map = useMemo(() => {
    if (!abs || !snapshot) return null;
    const { points, explained } = pca2(abs.vecs);
    const { assign } = kmeans(abs.vecs, K);
    const names = clusterNames(docs, assign, K);
    const W = 640;
    const H = 480;
    const pad = 26;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pos = points.map(([x, y]) => ({
      x: pad + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * pad),
      y: pad + ((y1 - y) / (y1 - y0 || 1)) * (H - 2 * pad),
    }));
    const clusters = Array.from({ length: K }, (_, c) => {
      const members = assign.map((a, i) => (a === c ? i : -1)).filter((i) => i >= 0);
      return {
        c,
        name: names[c] || `cluster ${c + 1}`,
        size: members.length,
        x: mean(members.map((i) => pos[i].x)),
        y: mean(members.map((i) => pos[i].y)),
      };
    }).sort((a, b) => b.size - a.size);
    // Nudge labels apart: bigger clusters keep their spot, later ones step down until clear.
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const c of clusters) {
      const w = c.name.length * 6.8;
      for (let tries = 0; tries < 30; tries++) {
        const box = { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y - 11, y1: c.y + 3 };
        if (!placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) {
          placed.push(box);
          break;
        }
        c.y += tries % 2 ? -16 * (tries + 1) : 16 * (tries + 1);
      }
      c.x = Math.min(W - w / 2 - 4, Math.max(w / 2 + 4, c.x));
      c.y = Math.min(H - 6, Math.max(14, c.y));
    }
    return { W, H, pos, assign, clusters, explained };
  }, [abs, snapshot, docs]);

  const runSearch = async (q: string) => {
    if (!q.trim() || !abs) return;
    setSearching(true);
    try {
      const r = await request<Embedded>({ type: 'embed', texts: [q.trim()] });
      const v = r.vectors;
      setHits(
        abs.vecs
          .map((d, i) => ({ i, s: dot(v, d) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 8),
      );
      setSelectedCluster(null);
    } finally {
      setSearching(false);
    }
  };

  /** Title → own abstract retrieval, embeddings vs BM25. */
  const evalResult = useMemo(() => {
    if (!abs || !titles || !snapshot) return null;
    const n = titles.length;
    const absTokens = snapshot.papers.map((p) => tokens(p.abstract));
    const score = bm25(absTokens);
    const embRanks: number[] = [];
    const kwRanks: number[] = [];
    for (let i = 0; i < n; i++) {
      embRanks.push(rankOf(abs.vecs.map((d) => dot(titles[i], d)), i));
      kwRanks.push(rankOf(score(tokens(snapshot.papers[i].title)), i));
    }
    const summarise = (r: number[]) => ({
      r1: mean(r.map((x) => (x === 1 ? 1 : 0))),
      r5: mean(r.map((x) => (x <= 5 ? 1 : 0))),
      mrr: mean(r.map((x) => 1 / x)),
    });
    const embOnly = embRanks.map((r, i) => (r === 1 && kwRanks[i] > 5 ? i : -1)).filter((i) => i >= 0);
    const kwOnly = kwRanks.map((r, i) => (r === 1 && embRanks[i] > 5 ? i : -1)).filter((i) => i >= 0);
    return { n, emb: summarise(embRanks), kw: summarise(kwRanks), embOnly, kwOnly, embRanks, kwRanks };
  }, [abs, titles, snapshot]);

  const papers = snapshot?.papers ?? [];
  const sel = selectedPaper !== null ? papers[selectedPaper] : null;
  const hitSet = new Set(hits.map((h) => h.i));
  const span = papers.length ? `${papers[papers.length - 1].published} to ${papers[0].published}` : '';

  // ---------------------------------------------------------------- render

  const gateOptions: GateOption[] = variants.map((v) => ({
    key: v.key,
    title: v.key === 'light' ? 'Light' : 'GPU',
    detail: `${v.dtype} · ${v.device === 'webgpu' ? 'GPU' : 'CPU'} · about ${v.sizeMB} MB`,
    note: v.key === 'light' ? 'Any device. About half a minute to read every abstract.' : 'Faster on a desktop GPU.',
  }));

  return (
    <>
      <Layer id="play">
        {model.status === 'ready' && <ModelSwitch storageKey={CONSENT_KEY} current={choice} options={gateOptions} />}
        {model.status !== 'ready' ? (
          <ModelGate
            intro={
              <>
                <span className="label accent">This plate maps the newest papers on your device</span>
                <p style={{ marginTop: '0.4rem' }}>
                  {snapshot
                    ? `${snapshot.papers.length} new arXiv papers in computer vision, multimedia and graphics (${span}).`
                    : 'Recent arXiv papers in computer vision, multimedia and graphics.'}{' '}
                  A small sentence-embedding model reads every abstract in your browser and places related papers
                  together. Nothing is sent anywhere.
                </p>
              </>
            }
            options={gateOptions}
            storageKey={CONSENT_KEY}
            choice={choice}
            onChoose={(k) => setChoice(k as RadarVariant['key'])}
            onStart={start}
            status={model.status}
            progress={model.progress}
            error={model.error}
            checking={!device}
          />
        ) : !map ? (
          <div className="panel" style={{ display: 'grid', gap: '0.5rem' }}>
            <span className="label accent">Reading {embedProgress?.label ?? 'abstracts'} on your device</span>
            <div className="progress">
              <i style={{ width: `${embedProgress ? Math.round((embedProgress.done / embedProgress.total) * 100) : 0}%` }} />
            </div>
            <span className="label">{embedProgress ? `${embedProgress.done} of ${embedProgress.total}` : 'Starting…'}</span>
          </div>
        ) : (
          <div className="es-grid">
            <div style={{ display: 'grid', gap: '0.6rem' }}>
              <div className="radar-map">
                <svg viewBox={`0 0 ${map.W} ${map.H}`} role="img" aria-label="Map of recent papers, related papers placed together">
                  {map.pos.map((p, i) => {
                    const on =
                      (selectedCluster !== null && map.assign[i] === selectedCluster) || hitSet.has(i) || selectedPaper === i;
                    return (
                      <circle
                        key={i}
                        cx={p.x}
                        cy={p.y}
                        r={selectedPaper === i ? 6 : on ? 4.2 : 3}
                        className={`radar-dot ${on ? 'on' : ''} ${selectedPaper === i ? 'sel' : ''}`}
                        onClick={() => setSelectedPaper(i)}
                      >
                        <title>{papers[i].title}</title>
                      </circle>
                    );
                  })}
                  {map.clusters.map((c) => (
                    <text
                      key={c.c}
                      x={c.x}
                      y={c.y}
                      textAnchor="middle"
                      className={`radar-label ${selectedCluster === c.c ? 'on' : ''}`}
                      onClick={() => {
                        setSelectedCluster(selectedCluster === c.c ? null : c.c);
                        setHits([]);
                      }}
                    >
                      {c.name}
                    </text>
                  ))}
                </svg>
              </div>
              <span className="label">
                Each dot is a paper. Nearby dots read alike to the model. Click a dot to read it, or a label to light up its
                cluster.
              </span>
            </div>

            <div style={{ display: 'grid', gap: '0.9rem', alignContent: 'start' }}>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch(query);
                }}
              >
                <input
                  className="field"
                  style={{ flex: 1, minWidth: 0 }}
                  placeholder="Search by meaning, e.g. video generation"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Search papers by meaning"
                />
                <button className="btn" disabled={searching || !query.trim()}>
                  Find
                </button>
              </form>

              {sel ? (
                <div className="panel" style={{ display: 'grid', gap: '0.4rem' }}>
                  <span className="label accent">
                    {sel.primary} · {sel.published}
                  </span>
                  <a href={`https://arxiv.org/abs/${sel.id}`} className="radar-title" target="_blank" rel="noreferrer">
                    {sel.title}
                  </a>
                  <span className="small muted">
                    {sel.authors.join(', ')}
                    {sel.authorCount > sel.authors.length ? ` and ${sel.authorCount - sel.authors.length} more` : ''}
                  </span>
                  <p className="small" style={{ margin: 0 }}>
                    {sel.abstract}
                  </p>
                  <button type="button" className="chip" style={{ justifySelf: 'start' }} onClick={() => setSelectedPaper(null)}>
                    close
                  </button>
                </div>
              ) : hits.length ? (
                <div className="panel">
                  <span className="label accent">Closest in meaning to “{query}”</span>
                  <ol className="radar-list">
                    {hits.map((h) => (
                      <li key={h.i}>
                        <button type="button" onClick={() => setSelectedPaper(h.i)}>
                          {papers[h.i].title}
                        </button>
                        <span className="mono small muted">{h.s.toFixed(2)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}

              <div className="panel">
                <span className="label accent">Clusters</span>
                <div className="chips" style={{ marginTop: '0.5rem' }}>
                  {map.clusters.map((c) => (
                    <button
                      key={c.c}
                      type="button"
                      className="chip"
                      aria-pressed={selectedCluster === c.c}
                      onClick={() => {
                        setSelectedCluster(selectedCluster === c.c ? null : c.c);
                        setHits([]);
                      }}
                    >
                      {c.name} · {c.size}
                    </button>
                  ))}
                </div>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                {snapshot?.source === 'live' ? 'Live feed' : 'Snapshot'} of {papers.length} papers, {span}, fetched {snapshot?.fetchedAt.slice(0, 10)}.
              </p>
            </div>
          </div>
        )}
      </Layer>

      <Layer id="inside">
        <div className="prose">
          <p>
            MiniLM turns each abstract into 384 numbers. It reads the text as tokens, runs six transformer layers, then
            averages the token vectors into one and scales it to length one. It was trained on a billion sentence pairs
            to put sentences that mean the same thing close together, so &ldquo;novel view synthesis&rdquo; and
            &ldquo;rendering unseen camera angles&rdquo; land near each other without sharing a word.
          </p>
          <p>
            The map flattens 384 dimensions to two with PCA, which keeps the broadest directions of variation and loses
            the rest, so distances on the map are only a rough guide. The clusters are found in the full 384 dimensions
            (spherical k-means, k = {K}) and named by the words most over-represented in each.
          </p>
        </div>
        {abs && map && (
          <div className="stats" style={{ marginTop: '1rem' }}>
            <div className="stat">
              <b>{papers.length}</b>
              <span className="label">papers read on your device</span>
            </div>
            <div className="stat">
              <b>{Math.round(abs.ms / papers.length)} ms</b>
              <span className="label">per abstract</span>
            </div>
            <div className="stat">
              <b>384</b>
              <span className="label">numbers per paper</span>
            </div>
            <div className="stat">
              <b>{((map.explained[0] + map.explained[1]) * 100).toFixed(0)}%</b>
              <span className="label">variance the map shows</span>
            </div>
          </div>
        )}
        <p className="small muted" style={{ marginTop: '0.8rem' }}>
          Model: <span className="mono">{EMBED_ID}</span>. The snapshot is refreshed by a script that calls the arXiv
          API once; everything else happens in your browser.
        </p>
      </Layer>

      <Layer id="lineage">
        <Timeline steps={LINEAGE} />
      </Layer>

      <Layer id="measure">
        <div className="prose">
          <p>
            Is meaning-based search actually better than matching keywords? A retrieval test with a built-in answer key:
            use each paper&apos;s title as the query, search all {papers.length || 'the'} abstracts, and check where its own
            abstract lands. The baseline is BM25, the keyword ranking behind most search engines for thirty years.
          </p>
        </div>
        {evalResult ? (
          <div style={{ display: 'grid', gap: '1.1rem', marginTop: '1rem' }}>
            <table className="zs-table" style={{ maxWidth: 560 }}>
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Recall@1</th>
                  <th>Recall@5</th>
                  <th>MRR</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ['MiniLM embeddings', evalResult.emb],
                    ['BM25 keywords', evalResult.kw],
                  ] as const
                ).map(([name, m]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td className="mono">{(m.r1 * 100).toFixed(1)}%</td>
                    <td className="mono">{(m.r5 * 100).toFixed(1)}%</td>
                    <td className="mono">{m.mrr.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small muted" style={{ margin: 0 }}>
              {evalResult.n} queries, each with exactly one correct answer. Recall@k: share of titles whose own abstract
              ranks in the top k. MRR: mean of 1 / rank. Titles share many exact words with their abstracts, which is the
              case where keywords are strongest, so this test is a fair fight rather than a showcase.
            </p>
            <div className="radar-diff">
              <div>
                <span className="label accent">Only embeddings got these ({evalResult.embOnly.length})</span>
                <ul>
                  {evalResult.embOnly.slice(0, 4).map((i) => (
                    <li key={i}>
                      {papers[i].title} <span className="mono small muted">BM25 rank {evalResult.kwRanks[i]}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="label accent">Only keywords got these ({evalResult.kwOnly.length})</span>
                <ul>
                  {evalResult.kwOnly.slice(0, 4).map((i) => (
                    <li key={i}>
                      {papers[i].title} <span className="mono small muted">embedding rank {evalResult.embRanks[i]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Production retrieval usually runs both and fuses the rankings (reciprocal rank fusion), because each one
              fails on cases the other handles.
            </p>
          </div>
        ) : (
          <p className="muted small">The test runs once every abstract and title has been read in Play.</p>
        )}
      </Layer>
    </>
  );
}

const LINEAGE: TimelineStep[] = [
  {
    year: '1994',
    title: 'Okapi BM25',
    body: 'Robertson and colleagues refine term weighting with saturation and length normalisation. Still the baseline every neural retriever has to beat.',
    href: 'https://en.wikipedia.org/wiki/Okapi_BM25',
  },
  {
    year: '2013',
    title: 'word2vec: Efficient Estimation of Word Representations in Vector Space',
    body: 'Mikolov et al. learn word vectors where meaning becomes geometry: similar words, nearby points.',
    href: 'https://arxiv.org/abs/1301.3781',
  },
  {
    year: '2018',
    title: 'BERT',
    body: 'Devlin et al. pre-train a bidirectional transformer on masked words. Every token now gets a vector that depends on its context.',
    href: 'https://arxiv.org/abs/1810.04805',
  },
  {
    year: '2019',
    title: 'Sentence-BERT',
    body: 'Reimers and Gurevych fine-tune BERT in a siamese setup so whole sentences can be compared with one dot product, thousands of times faster than cross-encoding pairs.',
    href: 'https://arxiv.org/abs/1908.10084',
  },
  {
    year: '2020',
    title: 'MiniLM: Deep Self-Attention Distillation',
    body: 'Wang et al. distil large transformers into small ones by matching their attention. The 6-layer model on this page descends from it.',
    href: 'https://arxiv.org/abs/2002.10957',
  },
  {
    year: '2020',
    title: 'SPECTER: Document-level Representation Learning using Citation-informed Transformers',
    body: 'Cohan et al. train paper embeddings on citations: two papers are similar if one cites the other. The research-specific version of this map.',
    href: 'https://arxiv.org/abs/2004.07180',
  },
  {
    year: '2026',
    title: 'Field note: evaluation before features',
    body: 'In a RAG system over arbitrary websites, an evaluation harness like the one in Measure turned guesswork into numbers: tracing failures cut hallucination from 41% to 28% and raised Hit@1 from 60% to 80%.',
    href: 'https://github.com/shivashrestha/web-intelligence',
    mine: true,
  },
];
