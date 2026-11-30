/// <reference lib="webworker" />
// SlimSAM and CLIP's image tower, both off the main thread.
//
// SAM's split is what makes clicking feel instant: the heavy image encoder runs
// once per image, then the small prompt decoder runs on every click against the
// cached features.

import {
  AutoProcessor,
  CLIPVisionModelWithProjection,
  RawImage,
  SamModel,
  SamProcessor,
  Tensor,
  env,
} from '@huggingface/transformers';
import { CLIP_ID, SAM_ID, type Box, type SegRequest, type SegResponse, type SegVariant } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

type Processor = Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;

let sam: SamModel | null = null;
let samProcessor: SamProcessor | null = null;
let clip: Awaited<ReturnType<typeof CLIPVisionModelWithProjection.from_pretrained>> | null = null;
let clipProcessor: Processor | null = null;

interface Encoded {
  embeddings: Record<string, Tensor>;
  original_sizes: [number, number][];
  reshaped_input_sizes: [number, number][];
}
/** Small LRU of encoded images, so flipping back to a previous photo is free. */
const encoded = new Map<string, Encoded>();
const MAX_ENCODED = 3;

function post(msg: SegResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

function f32(t: Tensor): Float32Array {
  return (t.type === 'float32' ? t : t.to('float32')).data as Float32Array;
}

async function load(v: SegVariant) {
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (p: { status: string; name?: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status !== 'progress' || !p.file || !p.total) return;
    files.set(`${p.name}/${p.file}`, { loaded: p.loaded ?? 0, total: p.total });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    post({ type: 'progress', loaded, total });
  };

  const t0 = performance.now();
  const loaded = await Promise.all([
    SamModel.from_pretrained(SAM_ID, {
      device: v.device,
      dtype: { vision_encoder: v.samEncoder, prompt_encoder_mask_decoder: v.samDecoder },
      progress_callback,
    }),
    AutoProcessor.from_pretrained(SAM_ID, { progress_callback }),
    CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, { device: v.device, dtype: v.clip, progress_callback }),
    AutoProcessor.from_pretrained(CLIP_ID, { progress_callback }),
  ]);
  sam = loaded[0] as unknown as SamModel;
  samProcessor = loaded[1] as unknown as SamProcessor;
  clip = loaded[2];
  clipProcessor = loaded[3];
  post({ type: 'ready', loadMs: performance.now() - t0 });
}

async function encode(id: string, imageId: string, url: string) {
  if (!sam || !samProcessor) throw new Error('Model not loaded');
  const t0 = performance.now();
  const image = await RawImage.fromURL(url);
  const inputs = await samProcessor(image);
  const embeddings = (await sam.get_image_embeddings(inputs)) as Record<string, Tensor>;
  const ms = performance.now() - t0;

  encoded.delete(imageId);
  encoded.set(imageId, {
    embeddings,
    original_sizes: inputs.original_sizes,
    reshaped_input_sizes: inputs.reshaped_input_sizes,
  });
  while (encoded.size > MAX_ENCODED) encoded.delete(encoded.keys().next().value!);

  // Coarsest feature grid: [1, C, h, w].
  const coarse = Object.entries(embeddings)
    .filter(([k]) => k.startsWith('image_embeddings'))
    .map(([, t]) => t)
    .sort((a, b) => a.dims[2] - b.dims[2])[0];
  const [, C, h, w] = coarse.dims as [number, number, number, number];
  const features = featureRGB(f32(coarse), C, h * w);

  post(
    {
      type: 'encoded',
      id,
      ms,
      width: image.width,
      height: image.height,
      features,
      featureSize: [h, w],
      reshaped: inputs.reshaped_input_sizes[0],
      pixels: inputs.pixel_values.dims.slice(2) as [number, number],
    },
    [features.buffer],
  );
  await warmDecoder(encoded.get(imageId)!);
}

/**
 * Project each location's C-dim feature onto the top three principal components
 * of the grid and use them as red, green and blue. Locations the encoder treats
 * as the same kind of stuff come out the same colour.
 */
function featureRGB(data: Float32Array, C: number, N: number): Uint8ClampedArray {
  // data is channel-major: feature c of location i is data[c * N + i].
  const mu = new Float32Array(C);
  for (let c = 0; c < C; c++) {
    let s = 0;
    for (let i = 0; i < N; i++) s += data[c * N + i];
    mu[c] = s / N;
  }
  const comps: Float32Array[] = [];
  const proj: Float32Array[] = [];
  for (let k = 0; k < 3; k++) {
    let v = new Float32Array(C).map((_, c) => Math.sin((c + 1) * (k + 1) * 1.618) + 0.1);
    const u = new Float32Array(N);
    for (let it = 0; it < 20; it++) {
      // u = Xc v, then remove earlier components, then v = Xc^T u.
      u.fill(0);
      for (let c = 0; c < C; c++) {
        const vc = v[c];
        if (!vc) continue;
        const off = c * N;
        for (let i = 0; i < N; i++) u[i] += (data[off + i] - mu[c]) * vc;
      }
      for (const p of proj) {
        let d = 0;
        let n = 0;
        for (let i = 0; i < N; i++) {
          d += u[i] * p[i];
          n += p[i] * p[i];
        }
        const f = n ? d / n : 0;
        for (let i = 0; i < N; i++) u[i] -= f * p[i];
      }
      const next = new Float32Array(C);
      for (let c = 0; c < C; c++) {
        let s = 0;
        const off = c * N;
        for (let i = 0; i < N; i++) s += (data[off + i] - mu[c]) * u[i];
        next[c] = s;
      }
      let norm = 0;
      for (const x of next) norm += x * x;
      norm = Math.sqrt(norm) || 1;
      v = next.map((x) => x / norm);
    }
    comps.push(v);
    proj.push(u.slice());
  }
  const rgba = new Uint8ClampedArray(N * 4);
  proj.forEach((p, k) => {
    let m = 0;
    let s = 0;
    for (const x of p) m += x / N;
    for (const x of p) s += (x - m) ** 2 / N;
    const sd = Math.sqrt(s) || 1;
    for (let i = 0; i < N; i++) rgba[i * 4 + k] = 128 + 64 * ((p[i] - m) / sd);
  });
  for (let i = 0; i < N; i++) rgba[i * 4 + 3] = 255;
  return rgba;
}

async function runDecoder(enc: Encoded, points: [number, number][], labels: number[]) {
  const input_points = samProcessor!.reshape_input_points([[points]], enc.original_sizes, enc.reshaped_input_sizes);
  const input_labels = new Tensor('int64', BigInt64Array.from(labels.map(BigInt)), [1, 1, labels.length]);
  return sam!({ ...enc.embeddings, input_points, input_labels });
}

/** The first decoder run compiles GPU kernels; do it before the visitor clicks. */
let decoderWarm = false;
async function warmDecoder(enc: Encoded) {
  if (decoderWarm) return;
  decoderWarm = true;
  const [h, w] = enc.original_sizes[0];
  await runDecoder(enc, [[w / 2, h / 2]], [1]);
}

async function decode(id: string, imageId: string, points: [number, number][], labels: number[]) {
  if (!sam || !samProcessor) throw new Error('Model not loaded');
  const enc = encoded.get(imageId);
  if (!enc) throw new Error('Image is not encoded yet');
  const t0 = performance.now();

  // Shapes: points [batch=1, prompts=1, n, 2], labels [1, 1, n].
  const out = await runDecoder(enc, points, labels);
  const [maskTensor] = await samProcessor.post_process_masks(out.pred_masks, enc.original_sizes, enc.reshaped_input_sizes);

  const [, n, H, W] = maskTensor.dims as [number, number, number, number];
  const all = maskTensor.data as Uint8Array;
  const masks = Array.from({ length: n }, (_, k) => all.slice(k * H * W, (k + 1) * H * W));
  const iou = Array.from(f32(out.iou_scores));
  const logit = out.object_score_logits ? f32(out.object_score_logits)[0] : 10;
  const objectness = 1 / (1 + Math.exp(-logit));

  post(
    { type: 'decoded', id, ms: performance.now() - t0, width: W, height: H, masks, iou, objectness },
    masks.map((m) => m.buffer),
  );
}

async function embed(id: string, url: string, boxes: Box[]) {
  if (!clip || !clipProcessor) throw new Error('Model not loaded');
  const t0 = performance.now();
  const image = await RawImage.fromURL(url);
  const crops = boxes.length ? await Promise.all(boxes.map((b) => image.crop(b.map(Math.round) as Box))) : [image];
  const inputs = await clipProcessor(crops);
  const { image_embeds } = await clip(inputs);
  const [rows, dim] = image_embeds.dims as [number, number];
  const data = f32(image_embeds);
  const vectors = Array.from({ length: rows }, (_, r) => data.slice(r * dim, (r + 1) * dim));
  post({ type: 'embedded', id, ms: performance.now() - t0, vectors }, vectors.map((v) => v.buffer));
}

async function handle(msg: SegRequest) {
  try {
    if (msg.type === 'load') await load(msg.variant);
    else if (msg.type === 'encode') await encode(msg.id, msg.imageId, msg.url);
    else if (msg.type === 'decode') await decode(msg.id, msg.imageId, msg.points, msg.labels);
    else if (msg.type === 'embed') await embed(msg.id, msg.url, msg.boxes);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

// One request at a time: ONNX sessions are not safe to run concurrently.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<SegRequest>) => {
  queue = queue.then(() => handle(e.data));
};
