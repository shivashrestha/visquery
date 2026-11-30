// Messages between the Denoising Theater page and its training worker.

import type { Shape } from './diffusion';

export interface SampleRun {
  samples: Float32Array;
  /** Every particle's position after each step: [particle][step][x, y]. */
  paths: Float32Array;
  times: number[];
  ms: number;
}

export interface BenchRow {
  eta: 0 | 1;
  steps: number;
  swd: number;
  ms: number;
}

export type DiffRequest =
  | { type: 'load' }
  | { type: 'train'; id: string; shape: Shape; iterations: number; batch: number; resume?: boolean }
  | { type: 'sample'; id: string; steps: number; eta: number; n: number; seed: number }
  | { type: 'field'; id: string; t: number; grid: number }
  | { type: 'bench'; id: string; steps: number[]; n: number };

export type DiffResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | { type: 'trainProgress'; partial: true; id: string; iteration: number; loss: number; preview?: Float32Array }
  | { type: 'trained'; id: string; ms: number; params: number; losses: number[]; target: Float32Array; totalIterations: number }
  | ({ type: 'sampled'; id: string } & SampleRun)
  | { type: 'fielded'; id: string; field: Float32Array }
  | { type: 'benchProgress'; partial: true; id: string; row: BenchRow }
  | { type: 'benched'; id: string; rows: BenchRow[]; floor: number; noise: number }
  | { type: 'error'; id?: string; message: string };
