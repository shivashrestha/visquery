// Messages between the Cut Out page and its matting worker.
//
// Two models with opposite philosophies: MODNet is a tiny portrait specialist,
// BiRefNet lite a large generalist. Both are permissively licensed (Apache-2.0
// and MIT). RMBG-1.4 was left out on purpose: its licence is non-commercial.

export type MatteModel = 'modnet' | 'birefnet';
export type DType = 'q8' | 'fp16' | 'fp32';

export const MATTE_MODELS: Record<MatteModel, { id: string; name: string; kind: string; input: string; license: string }> = {
  modnet: {
    id: 'Xenova/modnet',
    name: 'MODNet',
    kind: 'portrait matting',
    input: 'shortest side 512 px',
    license: 'Apache-2.0',
  },
  birefnet: {
    id: 'onnx-community/BiRefNet_lite-ONNX',
    name: 'BiRefNet lite',
    kind: 'dichotomous segmentation',
    input: '1024 × 1024 px',
    license: 'MIT',
  },
};

export type Device = 'wasm' | 'webgpu';

export interface ModelPlan {
  device: Device;
  dtype: DType;
}

export interface MatteVariant {
  key: 'light' | 'full';
  /** Where the large model runs; MODNet always runs on the CPU (it is tiny, and some GPUs reject its shaders). */
  device: Device;
  models: Partial<Record<MatteModel, ModelPlan>>;
  sizeMB: number;
}

// BiRefNet is GPU only. On the CPU its fp32 activations at the fixed 1024 x 1024
// input exceed WebAssembly memory (std::bad_alloc), and the export does not
// accept a smaller input. Some GPUs refuse it too (WebGPU storage buffer limits);
// the page then explains why and falls back to MODNet alone.

export type MatteRequest =
  | { type: 'load'; variant: MatteVariant }
  | { type: 'cut'; id: string; url: string; model: MatteModel };

export type MatteResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | {
      type: 'cut';
      id: string;
      model: MatteModel;
      ms: number;
      width: number;
      height: number;
      /** Alpha matte at photo size, 0 = background, 255 = foreground. */
      alpha: Uint8Array;
    }
  | { type: 'error'; id?: string; message: string };

export function matteVariantsFor(webgpu: boolean, shaderF16: boolean): MatteVariant[] {
  const modnet = { device: 'wasm' as Device, dtype: 'q8' as DType };
  const light: MatteVariant = { key: 'light', device: 'wasm', models: { modnet }, sizeMB: 6 };
  if (!webgpu) return [light];
  const full: MatteVariant = shaderF16
    ? { key: 'full', device: 'webgpu', models: { modnet, birefnet: { device: 'webgpu', dtype: 'fp16' } }, sizeMB: 115 }
    : { key: 'full', device: 'webgpu', models: { modnet, birefnet: { device: 'webgpu', dtype: 'fp32' } }, sizeMB: 220 };
  return [light, full];
}
