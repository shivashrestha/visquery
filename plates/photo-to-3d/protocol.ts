// Messages between the Photo to 3D page and its depth worker.

export const DEPTH_ID = 'onnx-community/depth-anything-v2-small';

export interface DepthVariant {
  key: 'light' | 'full';
  device: 'wasm' | 'webgpu';
  dtype: 'q8' | 'fp16' | 'fp32';
  sizeMB: number;
}

export type DepthRequest =
  | { type: 'load'; variant: DepthVariant }
  | { type: 'estimate'; id: string; url: string };

export type DepthResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | {
      type: 'estimated';
      id: string;
      ms: number;
      /** Photo size in pixels. */
      width: number;
      height: number;
      /** Raw model output at model resolution, row-major. Relative inverse depth: larger is closer. */
      depth: Float32Array;
      depthSize: [number, number];
      /** The tensor size the network actually saw (a multiple of the 14 px patch size). */
      inputSize: [number, number];
    }
  | { type: 'error'; id?: string; message: string };

export function depthVariantsFor(webgpu: boolean, shaderF16: boolean): DepthVariant[] {
  const light: DepthVariant = { key: 'light', device: 'wasm', dtype: 'q8', sizeMB: 26 };
  if (!webgpu) return [light];
  const full: DepthVariant = shaderF16
    ? { key: 'full', device: 'webgpu', dtype: 'fp16', sizeMB: 47 }
    : { key: 'full', device: 'webgpu', dtype: 'fp32', sizeMB: 95 };
  return [light, full];
}
