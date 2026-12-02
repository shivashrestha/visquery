// Render passes. In compositing, one picture is pulled apart into passes: the beauty (the photo),
// a matte, a depth or normal pass, an ID matte with one flat colour per object. VisQuery's tools
// produce real versions of these with real models; the passes here are quick previews drawn
// with plain image processing (no model, a few milliseconds), so every tile and the home viewer
// can show "the picture and what a model makes of it" on any photo, including the visitor's.
//
//   segments  colour clusters (k-means) filled with flat ID-matte colours, outlined at the seams
//   palette   the same clusters filled with their own average colour: the picture's palette
//   edges     Sobel edge strength, light lines on a dark pass
//   noise     the forward diffusion step: the photo mixed with Gaussian noise
//   relief    a normal map, reading lightness as height (the lilac of every 3D artist's textures)

import type { Verb } from './verbs';

export type PassKind = 'photo' | 'segments' | 'palette' | 'edges' | 'noise' | 'relief';

export interface PassInfo {
  id: PassKind;
  title: string;
  /** What the preview is, in plain words. */
  note: string;
  /** The tool that makes the real thing. */
  tool?: string;
}

export const PASSES: PassInfo[] = [
  { id: 'photo', title: 'Photo', note: 'The picture as it is.' },
  {
    id: 'segments',
    title: 'Segments',
    note: 'Colour regions, one flat colour each, like an ID matte.',
    tool: 'segment-and-search',
  },
  { id: 'palette', title: 'Palette', note: 'Six colour clusters, each filled with its average: the picture reduced to its palette.', tool: 'embedding-space' },
  { id: 'edges', title: 'Edges', note: 'Where brightness changes fastest: the outlines a model starts from.', tool: 'background-removal' },
  { id: 'noise', title: 'Noise', note: 'The photo half-drowned in noise, as a diffusion model sees it mid-way.', tool: 'denoising-theater' },
  { id: 'relief', title: 'Relief', note: 'Lightness read as height and drawn as a normal map.', tool: 'photo-to-3d' },
];

export const passFor: Record<Verb, PassKind> = { read: 'segments', create: 'noise', explore: 'relief' };

export const getPass = (id: PassKind) => PASSES.find((p) => p.id === id)!;

// ID-matte colours: saturated, far apart in hue, readable on both themes.
const ID_COLOURS: [number, number, number][] = [
  [91, 87, 255],
  [0, 177, 64],
  [255, 91, 20],
  [255, 196, 0],
  [0, 184, 217],
  [233, 64, 160],
  [140, 220, 60],
  [150, 90, 255],
];

/** Cover-crop an image into a w x h canvas and return its pixels. */
export function sample(img: CanvasImageSource & { width: number; height: number }, w: number, h: number, focus: [number, number] = [0.5, 0.5]) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const iw = (img as HTMLImageElement).naturalWidth || img.width;
  const ih = (img as HTMLImageElement).naturalHeight || img.height;
  const s = Math.max(w / iw, h / ih);
  const dw = iw * s;
  const dh = ih * s;
  ctx.drawImage(img, (w - dw) * focus[0], (h - dh) * focus[1], dw, dh);
  return ctx.getImageData(0, 0, w, h);
}

function luminance(src: ImageData) {
  const { width: w, height: h, data } = src;
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  return L;
}

function blur(L: Float32Array, w: number, h: number, r: number) {
  // Two passes of a box blur in each direction: close enough to a Gaussian for a preview.
  const tmp = new Float32Array(L.length);
  let a = L.slice();
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += a[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = acc / (2 * r + 1);
        acc += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
      }
    }
    const out = new Float32Array(L.length);
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    a = out;
  }
  return a;
}

function sobel(L: Float32Array, w: number, h: number, x: number, y: number) {
  const at = (xx: number, yy: number) => L[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
  const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
  const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
  return [gx, gy] as const;
}

/** Deterministic pseudo-random numbers, so a pass looks the same on every redraw. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number) {
  const u = Math.max(rand(), 1e-7);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Box-average downscale so regions come from colour, not from texture and noise. */
function shrinkPixels(src: ImageData, maxSide: number) {
  const { width: w, height: h, data } = src;
  const s = Math.min(1, maxSide / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * s));
  const sh = Math.max(1, Math.round(h * s));
  const px = new Float32Array(sw * sh * 3);
  const cnt = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++) {
    const yy = Math.min(sh - 1, Math.floor((y / h) * sh));
    for (let x = 0; x < w; x++) {
      const j = yy * sw + Math.min(sw - 1, Math.floor((x / w) * sw));
      const i = (y * w + x) * 4;
      px[j * 3] += data[i];
      px[j * 3 + 1] += data[i + 1];
      px[j * 3 + 2] += data[i + 2];
      cnt[j]++;
    }
  }
  for (let j = 0; j < sw * sh; j++) for (let c = 0; c < 3; c++) px[j * 3 + c] /= cnt[j] || 1;
  return { px, sw, sh };
}

function segments(src: ImageData, k = 6, own = false): ImageData {
  const { width: w, height: h, data } = src;
  // k-means runs on a small, averaged copy (at most 150 px a side), seeded from a lightness-sorted spread.
  const { px, sw, sh } = shrinkPixels(src, 150);
  const n = sw * sh;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => px[a * 3] + px[a * 3 + 1] + px[a * 3 + 2] - (px[b * 3] + px[b * 3 + 1] + px[b * 3 + 2]));
  const cent = new Float32Array(k * 3);
  for (let c = 0; c < k; c++) {
    const i = order[Math.floor(((c + 0.5) / k) * n)];
    cent.set(px.subarray(i * 3, i * 3 + 3), c * 3);
  }
  const label = new Uint8Array(n);
  for (let it = 0; it < 10; it++) {
    const sum = new Float32Array(k * 3);
    const cnt = new Uint32Array(k);
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < k; c++) {
        const dr = px[i * 3] - cent[c * 3];
        const dg = px[i * 3 + 1] - cent[c * 3 + 1];
        const db = px[i * 3 + 2] - cent[c * 3 + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      label[i] = best;
      sum[best * 3] += px[i * 3];
      sum[best * 3 + 1] += px[i * 3 + 1];
      sum[best * 3 + 2] += px[i * 3 + 2];
      cnt[best]++;
    }
    for (let c = 0; c < k; c++) if (cnt[c]) for (let j = 0; j < 3; j++) cent[c * 3 + j] = sum[c * 3 + j] / cnt[c];
  }
  // Full-size labels: each pixel of a softened copy of the photo takes its nearest centre, so region
  // edges follow the picture smoothly instead of stepping in blocks.
  const N = w * h;
  const r = Math.max(1, Math.round(Math.min(w, h) / 160));
  const chan = [0, 1, 2].map((c) => {
    const a = new Float32Array(N);
    for (let i = 0; i < N; i++) a[i] = data[i * 4 + c];
    return blur(a, w, h, r);
  });
  let full = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    let best = 0;
    let bd = Infinity;
    for (let c = 0; c < k; c++) {
      const dr = chan[0][i] - cent[c * 3];
      const dg = chan[1][i] - cent[c * 3 + 1];
      const db = chan[2][i] - cent[c * 3 + 2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    full[i] = best;
  }
  // Two rounds of 3x3 majority vote so regions read as shapes, not speckle.
  const votes = new Uint8Array(k);
  for (let round = 0; round < 2; round++) {
    const next = new Uint8Array(N);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        votes.fill(0);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) votes[full[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))]]++;
        let best = full[y * w + x];
        for (let c = 0; c < k; c++) if (votes[c] > votes[best]) best = c;
        next[y * w + x] = best;
      }
    }
    full = next;
  }
  // Palette: a strip along the bottom shows each colour, as wide as its share of the picture.
  const strip = own ? Math.max(6, Math.round(h * 0.16)) : 0;
  const stripColour = new Uint8Array(w);
  if (own) {
    const share = new Float64Array(k);
    for (let i = 0; i < N; i++) share[full[i]]++;
    const byShare = Array.from({ length: k }, (_, c) => c).filter((c) => share[c] > 0).sort((a, b) => share[b] - share[a]);
    let x0 = 0;
    for (const c of byShare) {
      const x1 = Math.round(x0 + (share[c] / N) * w);
      for (let x = x0; x < Math.min(w, x1); x++) stripColour[x] = c;
      x0 = x1;
    }
    for (let x = x0; x < w; x++) stripColour[x] = byShare[byShare.length - 1] ?? 0;
  }
  // Flat ID colours, one-pixel dark seams, and a little of the photo's shading.
  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = full[i];
      const seam = (x + 1 < w && full[i + 1] !== l) || (y + 1 < h && full[i + w] !== l);
      if (own) {
        // Palette: each region in its own average colour; a white rule above the strip.
        const inStrip = y >= h - strip;
        const rule = y === h - strip - 1 || y === h - strip - 2;
        const c = inStrip ? stripColour[x] : l;
        out.data[i * 4] = rule ? 255 : cent[c * 3];
        out.data[i * 4 + 1] = rule ? 255 : cent[c * 3 + 1];
        out.data[i * 4 + 2] = rule ? 255 : cent[c * 3 + 2];
        out.data[i * 4 + 3] = 255;
        continue;
      }
      const [cr, cg, cb] = ID_COLOURS[l % ID_COLOURS.length];
      const shade = 0.82 + 0.3 * ((data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 765 - 0.5);
      out.data[i * 4] = seam ? 14 : Math.min(255, cr * shade);
      out.data[i * 4 + 1] = seam ? 14 : Math.min(255, cg * shade);
      out.data[i * 4 + 2] = seam ? 16 : Math.min(255, cb * shade);
      out.data[i * 4 + 3] = 255;
    }
  }
  return out;
}

function edges(src: ImageData): ImageData {
  const { width: w, height: h } = src;
  const L = blur(luminance(src), w, h, 1);
  const mag = new Float32Array(w * h);
  let hi = 1e-6;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [gx, gy] = sobel(L, w, h, x, y);
      const m = Math.hypot(gx, gy);
      mag[y * w + x] = m;
      if (m > hi) hi = m;
    }
  const out = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = Math.pow(Math.min(1, (mag[i] / hi) * 2.2), 0.75);
    out.data[i * 4] = 24 + v * 231;
    out.data[i * 4 + 1] = 24 + v * 231;
    out.data[i * 4 + 2] = 26 + v * 229;
    out.data[i * 4 + 3] = 255;
  }
  return out;
}

/** x_t = sqrt(a) x_0 + sqrt(1 - a) e, with a = cos^2 schedule at step t in [0, 1]. */
function noise(src: ImageData, t = 0.62, seed = 7): ImageData {
  const { width: w, height: h, data } = src;
  const a = Math.cos(((t + 0.008) / 1.008) * (Math.PI / 2)) ** 2;
  const sa = Math.sqrt(a);
  const sn = Math.sqrt(1 - a);
  const rand = rng(seed);
  const out = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) {
      const x0 = data[i * 4 + c] / 127.5 - 1;
      const xt = sa * x0 + sn * gaussian(rand) * 0.9;
      out.data[i * 4 + c] = Math.max(0, Math.min(255, (xt + 1) * 127.5));
    }
    out.data[i * 4 + 3] = 255;
  }
  return out;
}

function relief(src: ImageData): ImageData {
  const { width: w, height: h } = src;
  const H = blur(luminance(src), w, h, Math.max(1, Math.round(Math.min(w, h) / 160)));
  const strength = Math.min(w, h) / 22;
  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [gx, gy] = sobel(H, w, h, x, y);
      let nx = -gx * strength;
      let ny = gy * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const i = y * w + x;
      out.data[i * 4] = (nx * 0.5 + 0.5) * 255;
      out.data[i * 4 + 1] = (ny * 0.5 + 0.5) * 255;
      out.data[i * 4 + 2] = (nz * 0.5 + 0.5) * 255;
      out.data[i * 4 + 3] = 255;
    }
  return out;
}

/** Compute a pass from cover-cropped pixels. Returns new pixels the same size. */
export function computePass(kind: PassKind, src: ImageData, opts: { t?: number; seed?: number } = {}): ImageData {
  switch (kind) {
    case 'photo':
      return src;
    case 'segments':
      return segments(src);
    case 'palette':
      return segments(src, 5, true);
    case 'edges':
      return edges(src);
    case 'noise':
      return noise(src, opts.t, opts.seed);
    case 'relief':
      return relief(src);
  }
}

/** Load an image element from a URL (sample path or object URL). */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}
