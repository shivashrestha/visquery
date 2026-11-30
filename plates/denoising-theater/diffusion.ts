// A complete, tiny diffusion model in plain TypeScript: noise schedules, an MLP
// noise predictor with hand-written backprop and Adam, DDPM/DDIM sampling, and
// sliced Wasserstein distance for evaluation. No ML library involved.

// ---------------------------------------------------------------- random

export function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare: number | null = null;
  const normal = () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    while (u === 0) u = uniform();
    const v = uniform();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
  return { uniform, normal };
}

// ---------------------------------------------------------------- schedules

/** Cumulative signal fraction alpha-bar for t = 0..T (index 0 is clean data). */
export function alphaBar(kind: 'linear' | 'cosine', T: number): Float64Array {
  const ab = new Float64Array(T + 1);
  ab[0] = 1;
  if (kind === 'linear') {
    // DDPM: beta from 1e-4 to 0.02 over 1000 steps, rescaled to T.
    const b0 = 1e-4 * (1000 / T);
    const b1 = 0.02 * (1000 / T);
    for (let t = 1; t <= T; t++) ab[t] = ab[t - 1] * (1 - (b0 + ((b1 - b0) * (t - 1)) / Math.max(1, T - 1)));
  } else {
    // Nichol and Dhariwal: alpha-bar follows a squared cosine.
    const s = 0.008;
    const f = (t: number) => Math.cos(((t / T + s) / (1 + s)) * (Math.PI / 2)) ** 2;
    for (let t = 1; t <= T; t++) ab[t] = Math.max(1e-5, Math.min(ab[t - 1] * 0.99999, f(t) / f(0)));
  }
  return ab;
}

// ---------------------------------------------------------------- data

export type Shape = 'facade' | 'spiral' | 'moons';

/** Points sampled along a shape, scaled to roughly [-1, 1]. */
export function sampleShape(shape: Shape, n: number, seed = 7): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(n * 2);
  const segs: [number, number, number, number][] = [];
  const arcs: [number, number, number, number, number][] = []; // cx, cy, radius, a0, a1
  if (shape === 'facade') {
    // A gabled building: walls, roof, an arched door and two windows.
    const L = -0.8;
    const R = 0.8;
    const B = -0.9;
    const E = 0.3;
    segs.push([L, B, R, B], [L, B, L, E], [R, B, R, E], [L, E, R, E], [L - 0.1, E, 0, 0.95], [R + 0.1, E, 0, 0.95], [L - 0.1, E, R + 0.1, E]);
    segs.push([-0.18, B, -0.18, -0.45], [0.18, B, 0.18, -0.45]);
    arcs.push([0, -0.45, 0.18, 0, Math.PI]);
    for (const cx of [-0.5, 0.5]) {
      const w = 0.14;
      segs.push([cx - w, -0.2, cx + w, -0.2], [cx - w, 0.12, cx + w, 0.12], [cx - w, -0.2, cx - w, 0.12], [cx + w, -0.2, cx + w, 0.12]);
    }
    arcs.push([0, 0.55, 0.12, 0, 2 * Math.PI]);
  }
  const lens = [
    ...segs.map(([a, b, c, d]) => Math.hypot(c - a, d - b)),
    ...arcs.map(([, , rad, a0, a1]) => rad * (a1 - a0)),
  ];
  const total = lens.reduce((s, x) => s + x, 0);
  for (let i = 0; i < n; i++) {
    let x = 0;
    let y = 0;
    if (shape === 'facade') {
      let pick = r.uniform() * total;
      let k = 0;
      while (k < lens.length - 1 && (pick -= lens[k]) > 0) k++;
      const u = r.uniform();
      if (k < segs.length) {
        const [a, b, c, d] = segs[k];
        x = a + (c - a) * u;
        y = b + (d - b) * u;
      } else {
        const [cx, cy, rad, a0, a1] = arcs[k - segs.length];
        const ang = a0 + (a1 - a0) * u;
        x = cx + rad * Math.cos(ang);
        y = cy + rad * Math.sin(ang);
      }
      x += r.normal() * 0.012;
      y += r.normal() * 0.012;
    } else if (shape === 'spiral') {
      const t = Math.sqrt(r.uniform()) * 3.2 * Math.PI;
      x = (t / 11) * Math.cos(t) + r.normal() * 0.03;
      y = (t / 11) * Math.sin(t) + r.normal() * 0.03;
    } else {
      const upper = r.uniform() < 0.5;
      const a = r.uniform() * Math.PI;
      x = upper ? Math.cos(a) - 0.5 : 1 - Math.cos(a) - 0.5;
      y = upper ? Math.sin(a) - 0.25 : 0.25 - Math.sin(a) - 0.25;
      x = x * 0.75 + r.normal() * 0.04;
      y = y * 0.75 + r.normal() * 0.04;
    }
    out[2 * i] = x;
    out[2 * i + 1] = y;
  }
  return out;
}

// ---------------------------------------------------------------- network

export const T_STEPS = 100;
const FREQS = 8;
const IN = 2 + 2 * FREQS;

function timeEmbed(t: number, out: Float32Array, off: number) {
  const s = t / T_STEPS;
  for (let k = 0; k < FREQS; k++) {
    const f = Math.pow(2, k) * Math.PI * s;
    out[off + 2 * k] = Math.sin(f);
    out[off + 2 * k + 1] = Math.cos(f);
  }
}

const sig = (x: number) => 1 / (1 + Math.exp(-x));

/** MLP: [x, y, time embedding] -> H -> H -> predicted noise (2). SiLU activations. */
export class NoiseNet {
  H: number;
  params: Float32Array[];
  private m: Float32Array[];
  private v: Float32Array[];
  private step = 0;

  constructor(H = 64, seed = 1) {
    this.H = H;
    const r = rng(seed);
    const init = (fanIn: number, size: number) => Float32Array.from({ length: size }, () => r.normal() * Math.sqrt(2 / fanIn));
    // W1 (H x IN), b1, W2 (H x H), b2, W3 (2 x H), b3
    this.params = [init(IN, H * IN), new Float32Array(H), init(H, H * H), new Float32Array(H), init(H, 2 * H).map((x) => x * 0.1), new Float32Array(2)];
    this.m = this.params.map((p) => new Float32Array(p.length));
    this.v = this.params.map((p) => new Float32Array(p.length));
  }

  get count() {
    return this.params.reduce((s, p) => s + p.length, 0);
  }

  /** Predict noise for one point; scratch buffers keep it allocation-free. */
  predict(x: number, y: number, t: number, u: Float32Array, a1: Float32Array, a2: Float32Array, out: Float32Array) {
    const [W1, b1, W2, b2, W3, b3] = this.params;
    const H = this.H;
    u[0] = x;
    u[1] = y;
    timeEmbed(t, u, 2);
    for (let h = 0; h < H; h++) {
      let z = b1[h];
      const row = h * IN;
      for (let i = 0; i < IN; i++) z += W1[row + i] * u[i];
      a1[h] = z * sig(z);
    }
    for (let h = 0; h < H; h++) {
      let z = b2[h];
      const row = h * H;
      for (let i = 0; i < H; i++) z += W2[row + i] * a1[i];
      a2[h] = z * sig(z);
    }
    for (let o = 0; o < 2; o++) {
      let z = b3[o];
      for (let i = 0; i < H; i++) z += W3[o * H + i] * a2[i];
      out[o] = z;
    }
  }

  /** One Adam step on a batch; returns the mean squared error of the noise prediction. */
  trainStep(data: Float32Array, ab: Float64Array, batch: number, lr: number, r: ReturnType<typeof rng>): number {
    const H = this.H;
    const [W1, b1, W2, b2, W3, b3] = this.params;
    const grads = this.params.map((p) => new Float32Array(p.length));
    const [gW1, gb1, gW2, gb2, gW3, gb3] = grads;
    const u = new Float32Array(IN);
    const z1 = new Float32Array(H);
    const a1 = new Float32Array(H);
    const z2 = new Float32Array(H);
    const a2 = new Float32Array(H);
    const dz2 = new Float32Array(H);
    const dz1 = new Float32Array(H);
    const n = data.length / 2;
    let loss = 0;

    for (let s = 0; s < batch; s++) {
      const j = Math.floor(r.uniform() * n);
      const t = 1 + Math.floor(r.uniform() * T_STEPS);
      const e0 = r.normal();
      const e1 = r.normal();
      const sa = Math.sqrt(ab[t]);
      const sb = Math.sqrt(1 - ab[t]);
      u[0] = sa * data[2 * j] + sb * e0;
      u[1] = sa * data[2 * j + 1] + sb * e1;
      timeEmbed(t, u, 2);
      for (let h = 0; h < H; h++) {
        let z = b1[h];
        const row = h * IN;
        for (let i = 0; i < IN; i++) z += W1[row + i] * u[i];
        z1[h] = z;
        a1[h] = z * sig(z);
      }
      for (let h = 0; h < H; h++) {
        let z = b2[h];
        const row = h * H;
        for (let i = 0; i < H; i++) z += W2[row + i] * a1[i];
        z2[h] = z;
        a2[h] = z * sig(z);
      }
      const d = [0, 0];
      for (let o = 0; o < 2; o++) {
        let z = b3[o];
        for (let i = 0; i < H; i++) z += W3[o * H + i] * a2[i];
        const diff = z - (o === 0 ? e0 : e1);
        loss += diff * diff;
        d[o] = (2 * diff) / batch;
      }
      // Backward through layer 3.
      for (let o = 0; o < 2; o++) {
        gb3[o] += d[o];
        for (let i = 0; i < H; i++) gW3[o * H + i] += d[o] * a2[i];
      }
      for (let h = 0; h < H; h++) {
        const da2 = d[0] * W3[h] + d[1] * W3[H + h];
        const sg = sig(z2[h]);
        dz2[h] = da2 * sg * (1 + z2[h] * (1 - sg));
      }
      // Layer 2.
      dz1.fill(0);
      for (let h = 0; h < H; h++) {
        const g = dz2[h];
        gb2[h] += g;
        const row = h * H;
        for (let i = 0; i < H; i++) {
          gW2[row + i] += g * a1[i];
          dz1[i] += g * W2[row + i];
        }
      }
      // Layer 1.
      for (let h = 0; h < H; h++) {
        const sg = sig(z1[h]);
        const g = dz1[h] * sg * (1 + z1[h] * (1 - sg));
        gb1[h] += g;
        const row = h * IN;
        for (let i = 0; i < IN; i++) gW1[row + i] += g * u[i];
      }
    }

    // Adam.
    this.step++;
    const b1c = 1 - 0.9 ** this.step;
    const b2c = 1 - 0.999 ** this.step;
    this.params.forEach((p, k) => {
      const g = grads[k];
      const m = this.m[k];
      const v = this.v[k];
      for (let i = 0; i < p.length; i++) {
        m[i] = 0.9 * m[i] + 0.1 * g[i];
        v[i] = 0.999 * v[i] + 0.001 * g[i] * g[i];
        p[i] -= (lr * (m[i] / b1c)) / (Math.sqrt(v[i] / b2c) + 1e-8);
      }
    });
    return loss / (batch * 2);
  }
}

// ---------------------------------------------------------------- sampling

/**
 * Generalised DDIM sampler over an evenly strided subset of timesteps.
 * eta = 0 is deterministic DDIM; eta = 1 matches DDPM's stochastic step.
 * Returns final samples and, for the first `track` particles, every
 * intermediate position.
 */
export function sample(
  net: NoiseNet,
  ab: Float64Array,
  opts: { n: number; steps: number; eta: number; seed: number; track: number },
): { samples: Float32Array; paths: Float32Array; times: number[] } {
  const { n, steps, eta, seed, track } = opts;
  const r = rng(seed);
  const times: number[] = [];
  for (let k = 0; k < steps; k++) times.push(Math.round(T_STEPS - (k * T_STEPS) / steps));
  const xs = new Float32Array(n * 2);
  for (let i = 0; i < xs.length; i++) xs[i] = r.normal();
  const paths = new Float32Array(track * (steps + 1) * 2);
  const record = (k: number) => {
    for (let p = 0; p < track; p++) {
      paths[(p * (steps + 1) + k) * 2] = xs[2 * p];
      paths[(p * (steps + 1) + k) * 2 + 1] = xs[2 * p + 1];
    }
  };
  record(0);
  const H = net.H;
  const u = new Float32Array(IN);
  const a1 = new Float32Array(H);
  const a2 = new Float32Array(H);
  const eps = new Float32Array(2);
  for (let k = 0; k < steps; k++) {
    const t = times[k];
    const tPrev = k + 1 < steps ? times[k + 1] : 0;
    const at = ab[t];
    const ap = ab[tPrev];
    const sigma = eta * Math.sqrt(((1 - ap) / (1 - at)) * (1 - at / ap));
    for (let i = 0; i < n; i++) {
      net.predict(xs[2 * i], xs[2 * i + 1], t, u, a1, a2, eps);
      for (let o = 0; o < 2; o++) {
        const x = xs[2 * i + o];
        let x0 = (x - Math.sqrt(1 - at) * eps[o]) / Math.sqrt(at);
        x0 = Math.max(-2, Math.min(2, x0));
        const dir = Math.sqrt(Math.max(0, 1 - ap - sigma * sigma)) * eps[o];
        xs[2 * i + o] = Math.sqrt(ap) * x0 + dir + (tPrev > 0 ? sigma * r.normal() : 0);
      }
    }
    record(k + 1);
  }
  return { samples: xs, paths, times };
}

/** Predicted clean point minus current point, on a grid: the field the sampler follows at step t. */
export function field(net: NoiseNet, ab: Float64Array, t: number, grid: number): Float32Array {
  const H = net.H;
  const u = new Float32Array(IN);
  const a1 = new Float32Array(H);
  const a2 = new Float32Array(H);
  const eps = new Float32Array(2);
  const out = new Float32Array(grid * grid * 4);
  const at = ab[t];
  for (let gy = 0; gy < grid; gy++)
    for (let gx = 0; gx < grid; gx++) {
      const x = -1.6 + (3.2 * (gx + 0.5)) / grid;
      const y = -1.6 + (3.2 * (gy + 0.5)) / grid;
      net.predict(x, y, t, u, a1, a2, eps);
      const x0 = (x - Math.sqrt(1 - at) * eps[0]) / Math.sqrt(at);
      const y0 = (y - Math.sqrt(1 - at) * eps[1]) / Math.sqrt(at);
      const k = (gy * grid + gx) * 4;
      out[k] = x;
      out[k + 1] = y;
      out[k + 2] = Math.max(-2, Math.min(2, x0)) - x;
      out[k + 3] = Math.max(-2, Math.min(2, y0)) - y;
    }
  return out;
}

/** Sliced Wasserstein-1 distance between two equally sized 2D point sets. */
export function slicedWasserstein(a: Float32Array, b: Float32Array, projections = 64): number {
  const n = Math.min(a.length, b.length) / 2;
  let total = 0;
  const pa = new Float32Array(n);
  const pb = new Float32Array(n);
  for (let k = 0; k < projections; k++) {
    const ang = (Math.PI * k) / projections;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    for (let i = 0; i < n; i++) {
      pa[i] = a[2 * i] * c + a[2 * i + 1] * s;
      pb[i] = b[2 * i] * c + b[2 * i + 1] * s;
    }
    pa.sort();
    pb.sort();
    let d = 0;
    for (let i = 0; i < n; i++) d += Math.abs(pa[i] - pb[i]);
    total += d / n;
  }
  return total / projections;
}
