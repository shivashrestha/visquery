import type { NextConfig } from 'next';

// The Lab is fully static: every page prerenders, models run in the visitor's
// browser, and weights stream from the Hugging Face CDN (never from Vercel).
//
// COOP + COEP make the page cross-origin isolated, which unlocks
// SharedArrayBuffer and multi-threaded WASM for ONNX Runtime. COEP is
// `credentialless` (not `require-corp`) so cross-origin model weights and the
// ORT wasm binaries from public CDNs still load without CORP headers.
const isolationHeaders = [
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
];

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];

// Routes of VisQuery v1 (the architecture search app, archived at tag
// legacy-v1). Search engines still hold them, so send them home for good.
const legacyRoutes = [
  '/library',
  '/collections',
  '/building/:id*',
  '/journal',
  '/journal/:slug*',
  '/studio',
  '/search',
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [{ source: '/:path*', headers: [...isolationHeaders, ...securityHeaders] }];
  },
  async redirects() {
    return legacyRoutes.map((source) => ({ source, destination: '/', permanent: true }));
  },
  // transformers.js ships Node-only optional deps; never bundle them for the browser.
  turbopack: {
    resolveAlias: {
      sharp: { browser: './lib/empty.ts' },
      'onnxruntime-node': { browser: './lib/empty.ts' },
    },
  },
};

export default nextConfig;
