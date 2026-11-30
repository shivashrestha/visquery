// Messages between the Segment and Search page and its worker, which hosts two
// models: SlimSAM (promptable segmentation) and CLIP's image tower (search).
//
// SlimSAM is SAM ViT-B pruned to about 1% of its parameters. SAM 2.1 tiny was
// tried first, but its masks come out degraded under transformers.js 4.3
// (predicted IoU around 0.2 on clean clicks, on both WebGPU and WASM), so it
// waits until that path is fixed upstream.

export const SAM_ID = 'Xenova/slimsam-77-uniform';
export const CLIP_ID = 'Xenova/clip-vit-base-patch32';

export type DType = 'q8' | 'fp16' | 'fp32';

export interface SegVariant {
  key: 'light' | 'full';
  device: 'wasm' | 'webgpu';
  samEncoder: DType;
  samDecoder: DType;
  clip: DType;
  /** Approximate first download for both models, from the repos' file sizes. */
  sizeMB: number;
}

/** [x0, y0, x1, y1] in pixels of the image as given. */
export type Box = [number, number, number, number];

export type SegRequest =
  | { type: 'load'; variant: SegVariant }
  | { type: 'encode'; id: string; imageId: string; url: string }
  | { type: 'decode'; id: string; imageId: string; points: [number, number][]; labels: number[] }
  | { type: 'embed'; id: string; url: string; boxes: Box[] };

export type SegResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | {
      type: 'encoded';
      id: string;
      ms: number;
      width: number;
      height: number;
      /** Encoder features projected onto their top 3 principal components, as RGBA pixels. */
      features: Uint8ClampedArray;
      featureSize: [number, number];
      /** Size the processor reports for the resized photo, and the tensor it fed the encoder. */
      reshaped: [number, number];
      pixels: [number, number];
    }
  | {
      type: 'decoded';
      id: string;
      ms: number;
      width: number;
      height: number;
      /** Three candidate masks (whole, part, sub-part), each width x height, 0 or 1. */
      masks: Uint8Array[];
      iou: number[];
      /** Probability that the prompt hit an object at all. */
      objectness: number;
    }
  | { type: 'embedded'; id: string; ms: number; vectors: Float32Array[] }
  | { type: 'error'; id?: string; message: string };

export function segVariantsFor(webgpu: boolean, shaderF16: boolean): SegVariant[] {
  const light: SegVariant = { key: 'light', device: 'wasm', samEncoder: 'q8', samDecoder: 'q8', clip: 'q8', sizeMB: 98 };
  if (!webgpu) return [light];
  const full: SegVariant = shaderF16
    ? { key: 'full', device: 'webgpu', samEncoder: 'fp16', samDecoder: 'fp32', clip: 'fp16', sizeMB: 195 }
    : { key: 'full', device: 'webgpu', samEncoder: 'fp32', samDecoder: 'fp32', clip: 'fp32', sizeMB: 373 };
  return [light, full];
}
