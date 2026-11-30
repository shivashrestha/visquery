/// <reference lib="webworker" />
// MiniLM sentence embeddings off the main thread: mean-pooled, unit length.

import { pipeline, env, type Tensor } from '@huggingface/transformers';
import { EMBED_ID, type RadarRequest, type RadarResponse, type RadarVariant } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

type Embedder = (texts: string[], opts: { pooling: 'mean'; normalize: boolean }) => Promise<Tensor>;
let embedder: Embedder | null = null;

function post(msg: RadarResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

async function load(v: RadarVariant) {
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
  const t0 = performance.now();
  embedder = (await pipeline('feature-extraction', EMBED_ID, {
    device: v.device,
    dtype: v.dtype,
    progress_callback,
  })) as unknown as Embedder;
  post({ type: 'ready', loadMs: performance.now() - t0 });
}

async function embed(id: string, texts: string[], batch = 16) {
  if (!embedder) throw new Error('Model not loaded');
  const t0 = performance.now();
  let dim = 0;
  let out: Float32Array | null = null;
  for (let i = 0; i < texts.length; i += batch) {
    const t = await embedder(texts.slice(i, i + batch), { pooling: 'mean', normalize: true });
    const f = t.type === 'float32' ? t : t.to('float32');
    dim = f.dims[1];
    out ??= new Float32Array(texts.length * dim);
    out.set(f.data as Float32Array, i * dim);
    post({ type: 'embedProgress', partial: true, id, done: Math.min(texts.length, i + batch), total: texts.length });
  }
  const vectors = out ?? new Float32Array(0);
  post({ type: 'embedded', id, ms: performance.now() - t0, dim, vectors }, [vectors.buffer]);
}

async function handle(msg: RadarRequest) {
  try {
    if (msg.type === 'load') await load(msg.variant);
    else if (msg.type === 'embed') await embed(msg.id, msg.texts, msg.batch);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<RadarRequest>) => {
  queue = queue.then(() => handle(e.data));
};
