/// <reference lib="webworker" />
// Finds the subject of a photo with BiRefNet lite 512, off the main thread. Returns a 512 x 512
// mask (0 = background, 255 = subject); the page stretches it back over the photo.

import { AutoModel, AutoProcessor, RawImage, env, type PreTrainedModel, type Processor, type Tensor } from '@huggingface/transformers';
import { SUBJECT_MODEL, type SubjectPlan, type SubjectRequest, type SubjectResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

let model: PreTrainedModel | null = null;
let processor: Processor | null = null;

function post(msg: SubjectResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

async function load(plan: SubjectPlan) {
  const t0 = performance.now();
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status !== 'progress' || !p.file || !p.total) return;
    files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    post({ type: 'progress', loaded, total });
  };
  processor = await AutoProcessor.from_pretrained(SUBJECT_MODEL.id, {});
  try {
    model = await AutoModel.from_pretrained(SUBJECT_MODEL.id, { device: plan.device, dtype: plan.dtype, progress_callback });
    post({ type: 'ready', loadMs: performance.now() - t0, device: plan.device });
  } catch (err) {
    if (plan.device === 'wasm') throw err;
    // Some GPUs refuse the model (buffer limits, driver bugs): the CPU is slower but works.
    model = await AutoModel.from_pretrained(SUBJECT_MODEL.id, { device: 'wasm', dtype: 'fp32', progress_callback });
    post({ type: 'ready', loadMs: performance.now() - t0, device: 'wasm' });
  }
}

async function segment(id: string, bitmap: ImageBitmap) {
  if (!model || !processor) throw new Error('The model is not loaded yet.');
  const t0 = performance.now();
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const image = new RawImage(px.data, canvas.width, canvas.height, 4).rgb();
  const inputs = await processor(image);
  const out = (await model({ input_image: inputs.pixel_values })) as Record<string, Tensor>;
  const logits = Object.values(out).at(-1)!;
  const data = logits.data as Float32Array;
  const side = logits.dims.at(-1)!;
  const mask = new Uint8Array(data.length);
  // The model returns logits; the subject probability is their sigmoid.
  for (let i = 0; i < data.length; i++) mask[i] = Math.round(255 / (1 + Math.exp(-data[i])));
  post({ type: 'mask', id, ms: performance.now() - t0, side, mask }, [mask.buffer]);
}

async function handle(msg: SubjectRequest) {
  try {
    if (msg.type === 'load') await load(msg.plan);
    else if (msg.type === 'segment') await segment(msg.id, msg.bitmap);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<SubjectRequest>) => {
  queue = queue.then(() => handle(e.data));
};
