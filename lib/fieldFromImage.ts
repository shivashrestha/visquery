// Build a hero point field from any image in the browser, in the same layout that
// scripts/build_assets.py writes for the sample photos (96 x 64 cells, 3:2 cover crop).

export interface FieldData {
  w: number;
  h: number;
  rgb: Uint8Array;
  lab: Int8Array;
  edge: Uint8Array;
}

export const FIELD_W = 96;
export const FIELD_H = 64;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** sRGB bytes to OKLab (Bjorn Ottosson, 2020). */
export function oklab(r: number, g: number, b: number): [number, number, number] {
  const rl = toLinear(r / 255);
  const gl = toLinear(g / 255);
  const bl = toLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
  const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
  const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const clampI8 = (v: number) => Math.max(-127, Math.min(127, Math.round(v)));

export async function fieldFromImage(url: string): Promise<FieldData> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = FIELD_W;
  const h = FIELD_H;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) * 0.4, dw, dh);
  const px = ctx.getImageData(0, 0, w, h).data;

  const n = w * h;
  const rgb = new Uint8Array(n * 3);
  const lab = new Int8Array(n * 3);
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4];
    const g = px[i * 4 + 1];
    const b = px[i * 4 + 2];
    rgb.set([r, g, b], i * 3);
    const [L, A, B] = oklab(r, g, b);
    lab[i * 3] = clampI8(L * 254 - 127);
    lab[i * 3 + 1] = clampI8(A * 317);
    lab[i * 3 + 2] = clampI8(B * 317);
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Sobel magnitude, normalised to its 98th percentile.
  const mags = new Float32Array(n);
  const at = (x: number, y: number) => lum[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      mags[y * w + x] = Math.hypot(gx, gy);
    }
  }
  const top = [...mags].sort((a, b) => a - b)[Math.floor(n * 0.98)] || 1;
  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i++) edge[i] = Math.min(255, Math.round((255 * mags[i]) / top));

  return { w, h, rgb, lab, edge };
}
