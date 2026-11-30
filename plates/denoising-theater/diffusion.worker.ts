/// <reference lib="webworker" />
// Trains and samples the tiny diffusion model off the main thread.

import { NoiseNet, T_STEPS, alphaBar, field, rng, sample, sampleShape, slicedWasserstein, type Shape } from './diffusion';
import type { DiffRequest, DiffResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const ab = alphaBar('cosine', T_STEPS);
let net: NoiseNet | null = null;
let shape: Shape = 'facade';
let totalIterations = 0;
let allLosses: number[] = [];
let trainMs = 0;
const r = rng(3);

function post(msg: DiffResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

async function train(id: string, s: Shape, iterations: number, batch: number, resume: boolean) {
  const data = sampleShape(s, 2000);
  if (!resume || !net || s !== shape) {
    net = new NoiseNet(64, 1);
    totalIterations = 0;
    allLosses = [];
    trainMs = 0;
  }
  shape = s;
  const fresh = totalIterations === 0;
  const t0 = performance.now();
  let running = allLosses.at(-1) ?? 0;
  for (let it = 1; it <= iterations; it++) {
    // A fresh run starts fast then settles; continued training stays at the low rate.
    const lr = fresh && it <= iterations * 0.7 ? 2e-3 : 5e-4;
    const l = net.trainStep(data, ab, batch, lr, r);
    running = fresh && it === 1 ? l : 0.97 * running + 0.03 * l;
    if (it % 25 === 0) allLosses.push(running);
    if (it % 100 === 0 || it === iterations) {
      const preview = it % 500 === 0 ? sample(net, ab, { n: 300, steps: 20, eta: 0, seed: 11, track: 0 }).samples : undefined;
      post({ type: 'trainProgress', partial: true, id, iteration: it, loss: running, preview }, preview ? [preview.buffer] : []);
      // Yield so progress messages flush while training.
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  totalIterations += iterations;
  trainMs += performance.now() - t0;
  const target = sampleShape(s, 400, 99);
  post(
    { type: 'trained', id, ms: trainMs, params: net.count, losses: [...allLosses], target, totalIterations },
    [target.buffer],
  );
}

function doSample(id: string, steps: number, eta: number, n: number, seed: number) {
  if (!net) throw new Error('Train the model first');
  const t0 = performance.now();
  const run = sample(net, ab, { n, steps, eta, seed, track: n });
  post({ type: 'sampled', id, ms: performance.now() - t0, ...run }, [run.samples.buffer, run.paths.buffer]);
}

async function bench(id: string, stepsList: number[], n: number) {
  if (!net) throw new Error('Train the model first');
  const ref = sampleShape(shape, n, 99);
  const rows = [];
  for (const eta of [0, 1] as const) {
    for (const steps of stepsList) {
      const t0 = performance.now();
      const { samples } = sample(net, ab, { n, steps, eta, seed: 5, track: 0 });
      const row = { eta, steps, swd: slicedWasserstein(samples, ref), ms: performance.now() - t0 };
      rows.push(row);
      post({ type: 'benchProgress', partial: true, id, row });
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  const floor = slicedWasserstein(sampleShape(shape, n, 123), ref);
  const r = rng(77);
  const noise = slicedWasserstein(Float32Array.from({ length: n * 2 }, () => r.normal()), ref);
  post({ type: 'benched', id, rows, floor, noise });
}

async function handle(msg: DiffRequest) {
  try {
    if (msg.type === 'load') post({ type: 'ready', loadMs: 0 });
    else if (msg.type === 'train') await train(msg.id, msg.shape, msg.iterations, msg.batch, msg.resume ?? false);
    else if (msg.type === 'sample') doSample(msg.id, msg.steps, msg.eta, msg.n, msg.seed);
    else if (msg.type === 'field') {
      if (!net) throw new Error('Train the model first');
      const f = field(net, ab, msg.t, msg.grid);
      post({ type: 'fielded', id: msg.id, field: f }, [f.buffer]);
    } else if (msg.type === 'bench') await bench(msg.id, msg.steps, msg.n);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<DiffRequest>) => {
  queue = queue.then(() => handle(e.data));
};
