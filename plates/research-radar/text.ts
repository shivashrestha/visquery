// Text utilities for the Research Radar: tokens, BM25 baseline, k-means and
// cluster naming. Small, dependency-free, deterministic.

import { dot, type Vec } from '@/lib/vec';

const STOP = new Set(
  (
    'a an and are as at be by can for from has have in into is it its of on or our that the their them these this to ' +
    'was we which with without while via using use used based between both but each more most such than then there ' +
    'they through under up over not new also may only one two three show shows propose proposed present presents ' +
    'approach approaches method methods model models paper results result task tasks existing however across while ' +
    'learning data large performance framework further first however achieve achieves state art extensive experiments ' +
    'demonstrate significantly well work works effective effectively different improve improves improved via toward ' +
    'towards novel recent address introduce introduces leverage leverages enable enables including given set key'
  ).split(' '),
);

export function tokens(s: string): string[] {
  return (s.toLowerCase().match(/[a-z][a-z0-9-]+/g) ?? []).filter((w) => w.length > 2 && !STOP.has(w));
}

/** Okapi BM25 over pre-tokenised documents: the keyword baseline for retrieval. */
export function bm25(docs: string[][], k1 = 1.2, b = 0.75) {
  const N = docs.length;
  const avgdl = docs.reduce((s, d) => s + d.length, 0) / N;
  const df = new Map<string, number>();
  const tfs = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const w of d) tf.set(w, (tf.get(w) ?? 0) + 1);
    for (const w of tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    return tf;
  });
  const idf = (w: string) => {
    const n = df.get(w) ?? 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };
  return (query: string[]): number[] =>
    tfs.map((tf, i) => {
      let s = 0;
      for (const w of new Set(query)) {
        const f = tf.get(w);
        if (!f) continue;
        s += (idf(w) * f * (k1 + 1)) / (f + k1 * (1 - b + (b * docs[i].length) / avgdl));
      }
      return s;
    });
}

/** Rank (1-based) of `target` when items are sorted by score, highest first. */
export function rankOf(scores: number[], target: number): number {
  const t = scores[target];
  let r = 1;
  for (let i = 0; i < scores.length; i++) if (i !== target && scores[i] > t) r++;
  return r;
}

/** Spherical k-means (cosine) with deterministic k-means++ seeding. */
export function kmeans(rows: Vec[], k: number, iters = 40): { assign: number[]; centroids: Float32Array[] } {
  const n = rows.length;
  const d = rows[0].length;
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const centroids: Float32Array[] = [Float32Array.from(rows[Math.floor(rand() * n)])];
  while (centroids.length < k) {
    const dist = rows.map((r) => Math.min(...centroids.map((c) => 1 - dot(r, c))));
    const total = dist.reduce((a, b) => a + b, 0);
    let pick = rand() * total;
    let i = 0;
    while (i < n - 1 && (pick -= dist[i]) > 0) i++;
    centroids.push(Float32Array.from(rows[i]));
  }
  const assign = new Array<number>(n).fill(0);
  for (let it = 0; it < iters; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bs = -Infinity;
      for (let c = 0; c < k; c++) {
        const s = dot(rows[i], centroids[c]);
        if (s > bs) {
          bs = s;
          best = c;
        }
      }
      if (assign[i] !== best) moved++;
      assign[i] = best;
    }
    for (let c = 0; c < k; c++) {
      const m = new Float32Array(d);
      let count = 0;
      for (let i = 0; i < n; i++)
        if (assign[i] === c) {
          count++;
          for (let j = 0; j < d; j++) m[j] += rows[i][j];
        }
      if (!count) continue;
      let norm = 0;
      for (let j = 0; j < d; j++) norm += m[j] * m[j];
      norm = Math.sqrt(norm) || 1;
      for (let j = 0; j < d; j++) m[j] /= norm;
      centroids[c] = m;
    }
    if (it > 0 && moved === 0) break;
  }
  return { assign, centroids };
}

/** Name each cluster by the words most over-represented in it relative to the whole set. */
export function clusterNames(docs: string[][], assign: number[], k: number, top = 3): string[] {
  const global = new Map<string, number>();
  const per = Array.from({ length: k }, () => new Map<string, number>());
  docs.forEach((d, i) => {
    for (const w of new Set(d)) {
      global.set(w, (global.get(w) ?? 0) + 1);
      per[assign[i]].set(w, (per[assign[i]].get(w) ?? 0) + 1);
    }
  });
  const sizes = Array.from({ length: k }, (_, c) => assign.filter((a) => a === c).length);
  return per.map((m, c) => {
    const scored = [...m.entries()]
      .filter(([, n]) => n >= Math.max(2, sizes[c] * 0.12))
      .map(([w, n]) => [w, (n / sizes[c]) * Math.log(docs.length / (global.get(w) ?? 1))] as const)
      .sort((a, b) => b[1] - a[1]);
    return scored
      .slice(0, top)
      .map(([w]) => w)
      .join(' · ');
  });
}
