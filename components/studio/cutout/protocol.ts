// Messages between the Pro cut-out page and its subject worker.
//
// BiRefNet lite at 512 x 512 (studioludens/birefnet-lite-512, MIT): a general "what is the
// subject" model small enough for an ordinary laptop GPU, and for the CPU when there is no GPU.
// It only gives the rough subject; the brush and the server's edge refinement do the rest.

export const SUBJECT_MODEL = {
  id: 'studioludens/birefnet-lite-512',
  name: 'BiRefNet lite 512',
  license: 'MIT',
  side: 512,
};

export type SubjectDevice = 'webgpu' | 'wasm';
export type SubjectDType = 'fp16' | 'fp32';

export interface SubjectPlan {
  device: SubjectDevice;
  dtype: SubjectDType;
  sizeMB: number;
}

export function subjectPlan(webgpu: boolean, shaderF16: boolean): SubjectPlan {
  if (webgpu && shaderF16) return { device: 'webgpu', dtype: 'fp16', sizeMB: 98 };
  if (webgpu) return { device: 'webgpu', dtype: 'fp32', sizeMB: 192 };
  return { device: 'wasm', dtype: 'fp32', sizeMB: 192 };
}

export type SubjectRequest =
  | { type: 'load'; plan: SubjectPlan }
  | { type: 'segment'; id: string; bitmap: ImageBitmap };

export type SubjectResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number; device: SubjectDevice }
  | { type: 'mask'; id: string; ms: number; side: number; mask: Uint8Array }
  | { type: 'error'; id?: string; message: string };
