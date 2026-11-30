/// <reference lib="webworker" />
// Background removal models off the main thread. Each returns an alpha matte
// at the photo's own size; the page does all compositing.

import { pipeline, RawImage, env } from '@huggingface/transformers';
import { MATTE_MODELS, type MatteModel, type MatteRequest, type MatteResponse, type MatteVariant, type ModelPlan } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

type Remover = (image: RawImage) => Promise<RawImage>;
const removers: Partial<Record<MatteModel, Remover>> = {};

function post(msg: MatteResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

const files = new Map<string, { loaded: number; total: number }>();

async function loadOne(key: MatteModel, { device, dtype }: ModelPlan) {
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
  const pipe = await pipeline('background-removal', MATTE_MODELS[key].id, { device, dtype, progress_callback });
  removers[key] = pipe as unknown as Remover;
}

async function load(v: MatteVariant) {
  const t0 = performance.now();
  await Promise.all(
    (Object.entries(v.models) as [MatteModel, ModelPlan][]).map(([key, m]) => loadOne(key, m)),
  );
  post({ type: 'ready', loadMs: performance.now() - t0 });
}

async function cut(id: string, url: string, model: MatteModel) {
  const remove = removers[model];
  if (!remove) throw new Error(`${MATTE_MODELS[model].name} is not loaded`);
  const t0 = performance.now();
  const image = await RawImage.fromURL(url);
  const out = await remove(image);
  const ms = performance.now() - t0;
  const rgba = out.data as Uint8ClampedArray;
  const alpha = new Uint8Array(out.width * out.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
  post({ type: 'cut', id, model, ms, width: out.width, height: out.height, alpha }, [alpha.buffer]);
}

async function handle(msg: MatteRequest) {
  try {
    if (msg.type === 'load') await load(msg.variant);
    else if (msg.type === 'cut') await cut(msg.id, msg.url, msg.model);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<MatteRequest>) => {
  queue = queue.then(() => handle(e.data));
};
