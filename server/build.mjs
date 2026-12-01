// Bundle the API into one file. It shares the planner and the plate registry with the site
// (../lib), so the bundle pulls those in and the container needs no node_modules at run time.

import { copyFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  tsconfig: 'tsconfig.json',
  minify: false,
  sourcemap: 'linked',
  legalComments: 'none',
  logLevel: 'info',
});
// The Research Radar's fallback feed, served until the first good arXiv fetch.
await copyFile('../public/radar/papers.json', 'dist/papers.json');
