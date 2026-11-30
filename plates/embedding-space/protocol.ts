// Messages between the Embedding Space page and its CLIP worker.

export const MODEL_ID = 'Xenova/clip-vit-base-patch32';

export interface ClipVariant {
  key: 'light' | 'full';
  device: 'wasm' | 'webgpu';
  dtype: 'q8' | 'fp16' | 'fp32';
  /** Approximate download for both towers, from the model repo's file sizes. */
  sizeMB: number;
}

export type ClipRequest =
  | { type: 'load'; variant: ClipVariant }
  | { type: 'image'; id: string; url: string }
  | { type: 'texts'; id: string; texts: string[] };

export type ClipResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | { type: 'image'; id: string; vector: Float32Array; ms: number }
  | { type: 'texts'; id: string; vectors: Float32Array[]; ms: number }
  | { type: 'error'; id?: string; message: string };

/** Light: int8 weights on the CPU, works everywhere. Full: half or full precision on the GPU. */
export function variantsFor(webgpu: boolean, shaderF16: boolean): ClipVariant[] {
  const light: ClipVariant = { key: 'light', device: 'wasm', dtype: 'q8', sizeMB: 147 };
  if (!webgpu) return [light];
  const full: ClipVariant = shaderF16
    ? { key: 'full', device: 'webgpu', dtype: 'fp16', sizeMB: 289 }
    : { key: 'full', device: 'webgpu', dtype: 'fp32', sizeMB: 578 };
  return [light, full];
}
