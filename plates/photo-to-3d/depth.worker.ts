/// <reference lib="webworker" />
// Depth Anything V2 (small) off the main thread. Returns the raw prediction at
// model resolution; the page normalises it, colours it and builds the mesh.

import { AutoModel, AutoProcessor, RawImage, env, type Tensor } from '@huggingface/transformers';
import { DEPTH_ID, type DepthRequest, type DepthResponse, type DepthVariant } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

let model: Awaited<ReturnType<typeof AutoModel.from_pretrained>> | null = null;
let processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> | null = null;

function post(msg: DepthResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

async function load(v: DepthVariant) {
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
  [model, processor] = await Promise.all([
    AutoModel.from_pretrained(DEPTH_ID, { device: v.device, dtype: v.dtype, progress_callback }),
    AutoProcessor.from_pretrained(DEPTH_ID, { progress_callback }),
  ]);
  post({ type: 'ready', loadMs: performance.now() - t0 });
}

async function estimate(id: string, url: string) {
  if (!model || !processor) throw new Error('Model not loaded');
  const t0 = performance.now();
  const image = await RawImage.fromURL(url);
  const inputs = await processor(image);
  const { predicted_depth } = (await model(inputs)) as { predicted_depth: Tensor };
  const ms = performance.now() - t0;

  const f = predicted_depth.type === 'float32' ? predicted_depth : predicted_depth.to('float32');
  const [h, w] = f.dims.slice(-2) as [number, number];
  const depth = (f.data as Float32Array).slice(0, h * w);
  const [ih, iw] = (inputs.pixel_values as Tensor).dims.slice(-2) as [number, number];
  post(
    {
      type: 'estimated',
      id,
      ms,
      width: image.width,
      height: image.height,
      depth,
      depthSize: [h, w],
      inputSize: [ih, iw],
    },
    [depth.buffer],
  );
}

async function handle(msg: DepthRequest) {
  try {
    if (msg.type === 'load') await load(msg.variant);
    else if (msg.type === 'estimate') await estimate(msg.id, msg.url);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<DepthRequest>) => {
  queue = queue.then(() => handle(e.data));
};
