// Small, dependency-free vector math for in-browser embedding exhibits.

export type Vec = Float32Array<ArrayBuffer>;

export function normalize(v: ArrayLike<number>): Vec {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s) || 1;
  const out: Vec = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function softmax(logits: number[]): number[] {
  const m = Math.max(...logits);
  const e = logits.map((x) => Math.exp(x - m));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / z);
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

/** Mean pairwise cosine within one set (a === b) or across two sets. */
export function meanCosine(a: Vec[], b: Vec[], same: boolean): number {
  const vals: number[] = [];
  for (let i = 0; i < a.length; i++) {
    for (let j = same ? i + 1 : 0; j < b.length; j++) vals.push(dot(a[i], b[j]));
  }
  return mean(vals);
}

export interface Projection {
  points: [number, number][];
  /** Share of total variance captured by each of the two components. */
  explained: [number, number];
}

/**
 * Two-component PCA by power iteration with deflation. Works on the n x d data
 * matrix directly (never forms the d x d covariance), which is cheap for the
 * few dozen 512-d vectors a plate holds.
 */
export function pca2(rows: Vec[], iters = 200): Projection {
  const n = rows.length;
  if (n === 0) return { points: [], explained: [0, 0] };
  const d = rows[0].length;
  const mu = new Float32Array(d);
  for (const r of rows) for (let k = 0; k < d; k++) mu[k] += r[k] / n;
  const X = rows.map((r) => {
    const c = new Float32Array(d);
    for (let k = 0; k < d; k++) c[k] = r[k] - mu[k];
    return c;
  });

  let total = 0;
  for (const x of X) total += dot(x, x);

  const comps: Float32Array[] = [];
  const variances: number[] = [];
  for (let c = 0; c < 2; c++) {
    // Deterministic start so the map does not jump between renders.
    let v: Vec = new Float32Array(d);
    for (let k = 0; k < d; k++) v[k] = Math.sin(k * (c + 1) * 12.9898) + 0.01;
    v = normalize(v);
    for (let it = 0; it < iters; it++) {
      const next = new Float32Array(d);
      for (const x of X) {
        let p = dot(x, v);
        for (const prev of comps) p -= dot(x, prev) * dot(prev, v);
        for (let k = 0; k < d; k++) next[k] += p * x[k];
      }
      for (const prev of comps) {
        const proj = dot(next, prev);
        for (let k = 0; k < d; k++) next[k] -= proj * prev[k];
      }
      v = normalize(next);
    }
    comps.push(v);
    let varc = 0;
    for (const x of X) varc += dot(x, v) ** 2;
    variances.push(varc);
  }

  // Fix sign so the first component points the same way on every recompute.
  for (const comp of comps) {
    let s = 0;
    for (let k = 0; k < d; k++) s += comp[k];
    if (s < 0) for (let k = 0; k < d; k++) comp[k] = -comp[k];
  }

  return {
    points: X.map((x) => [dot(x, comps[0]), dot(x, comps[1])]),
    explained: [variances[0] / (total || 1), variances[1] / (total || 1)],
  };
}
