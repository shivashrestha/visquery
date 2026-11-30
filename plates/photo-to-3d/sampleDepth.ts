/** Nearest-neighbour lookup of a row-major depth map at normalised (u, v). */
export function sampleDepth(depth: Float32Array, w: number, h: number, u: number, v: number): number {
  const x = Math.min(w - 1, Math.max(0, Math.round(u * (w - 1))));
  const y = Math.min(h - 1, Math.max(0, Math.round(v * (h - 1))));
  return depth[y * w + x];
}
