/// <reference lib="webworker" />
// CLIP runs here, off the main thread, so the page stays responsive while the
// GPU (WebGPU) or CPU (WASM) does the work.

import {
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  RawImage,
  env,
  type Tensor,
} from '@huggingface/transformers';
import { MODEL_ID, type ClipRequest, type ClipResponse, type ClipVariant } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

type Loaded = {
  processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
  tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
  vision: Awaited<ReturnType<typeof CLIPVisionModelWithProjection.from_pretrained>>;
  text: Awaited<ReturnType<typeof CLIPTextModelWithProjection.from_pretrained>>;
};

let models: Loaded | null = null;

function post(msg: ClipResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

function toFloat32Rows(t: Tensor): Float32Array[] {
  const f = t.type === 'float32' ? t : t.to('float32');
  const [rows, dim] = f.dims as [number, number];
  const data = f.data as Float32Array;
  return Array.from({ length: rows }, (_, r) => data.slice(r * dim, (r + 1) * dim));
}

async function load(variant: ClipVariant) {
  // Sum byte progress over every file of both towers.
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

  const opts = { device: variant.device, dtype: variant.dtype, progress_callback } as const;
  const t0 = performance.now();
  const [processor, tokenizer, vision, text] = await Promise.all([
    AutoProcessor.from_pretrained(MODEL_ID, { progress_callback }),
    AutoTokenizer.from_pretrained(MODEL_ID, { progress_callback }),
    CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, opts),
    CLIPTextModelWithProjection.from_pretrained(MODEL_ID, opts),
  ]);
  models = { processor, tokenizer, vision, text };
  post({ type: 'ready', loadMs: performance.now() - t0 });
}

async function embedImage(id: string, url: string) {
  if (!models) throw new Error('Model not loaded');
  const t0 = performance.now();
  const image = await RawImage.fromURL(url);
  const inputs = await models.processor(image);
  const { image_embeds } = await models.vision(inputs);
  const [vector] = toFloat32Rows(image_embeds);
  post({ type: 'image', id, vector, ms: performance.now() - t0 }, [vector.buffer]);
}

async function embedTexts(id: string, texts: string[]) {
  if (!models) throw new Error('Model not loaded');
  const t0 = performance.now();
  const tokens = models.tokenizer(texts, { padding: true, truncation: true });
  const { text_embeds } = await models.text(tokens);
  const vectors = toFloat32Rows(text_embeds);
  post({ type: 'texts', id, vectors, ms: performance.now() - t0 }, vectors.map((v) => v.buffer));
}

async function handle(msg: ClipRequest) {
  try {
    if (msg.type === 'load') await load(msg.variant);
    else if (msg.type === 'image') await embedImage(msg.id, msg.url);
    else if (msg.type === 'texts') await embedTexts(msg.id, msg.texts);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

// One request at a time: ONNX sessions are not safe to run concurrently.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<ClipRequest>) => {
  queue = queue.then(() => handle(e.data));
};
