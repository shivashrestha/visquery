// Messages between the Research Radar page and its sentence-embedding worker.

export const EMBED_ID = 'Xenova/all-MiniLM-L6-v2';

export interface RadarVariant {
  key: 'light' | 'full';
  device: 'wasm' | 'webgpu';
  dtype: 'q8' | 'fp16' | 'fp32';
  sizeMB: number;
}

export interface Paper {
  id: string;
  title: string;
  abstract: string;
  authors: string[];
  authorCount: number;
  published: string;
  primary: string;
  categories: string[];
}

export interface RadarSnapshot {
  fetchedAt: string;
  categories: string[];
  papers: Paper[];
}

export type RadarRequest =
  | { type: 'load'; variant: RadarVariant }
  | { type: 'embed'; id: string; texts: string[]; batch?: number };

export type RadarResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | { type: 'embedProgress'; partial: true; id: string; done: number; total: number }
  | { type: 'embedded'; id: string; ms: number; dim: number; vectors: Float32Array }
  | { type: 'error'; id?: string; message: string };

export function radarVariantsFor(webgpu: boolean, shaderF16: boolean): RadarVariant[] {
  const light: RadarVariant = { key: 'light', device: 'wasm', dtype: 'q8', sizeMB: 22 };
  if (!webgpu) return [light];
  const full: RadarVariant = shaderF16
    ? { key: 'full', device: 'webgpu', dtype: 'fp16', sizeMB: 43 }
    : { key: 'full', device: 'webgpu', dtype: 'fp32', sizeMB: 86 };
  return [light, full];
}
