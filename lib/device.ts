// Capability check run once per visit. Decides which model variants a plate
// offers by default, so phones and GPU-less machines still get a working page.

export type Tier = 'A' | 'B' | 'C';

export interface DeviceReport {
  webgpu: boolean;
  /** GPU supports half-precision shaders (needed for fp16 weights on WebGPU). */
  shaderF16: boolean;
  adapter?: string;
  maxBufferMB?: number;
  /** navigator.deviceMemory, Chromium only, capped at 8 by the browser. */
  memoryGB?: number;
  cores?: number;
  /** Cross-origin isolated: multi-threaded WASM available. */
  isolated: boolean;
  mobile: boolean;
  tier: Tier;
}

export const TIER_NOTES: Record<Tier, string> = {
  A: 'Desktop GPU via WebGPU. Full-precision models run here.',
  B: 'Compressed models run here, on WebGPU or the CPU.',
  C: 'No usable GPU detected. Plates fall back to small models or precomputed results.',
};

let cached: Promise<DeviceReport> | null = null;

export function detectDevice(): Promise<DeviceReport> {
  cached ??= probe();
  return cached;
}

async function probe(): Promise<DeviceReport> {
  const nav = navigator as Navigator & { deviceMemory?: number };
  let webgpu = false;
  let shaderF16 = false;
  let adapterName: string | undefined;
  let maxBufferMB: number | undefined;

  if (nav.gpu) {
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        webgpu = true;
        shaderF16 = adapter.features.has('shader-f16');
        maxBufferMB = Math.round(adapter.limits.maxBufferSize / 1048576);
        const info = adapter.info;
        adapterName = [info?.vendor, info?.architecture].filter(Boolean).join(' ') || undefined;
      }
    } catch {
      webgpu = false;
    }
  }

  const memoryGB = nav.deviceMemory;
  const cores = nav.hardwareConcurrency;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(nav.userAgent);
  const roomy = memoryGB === undefined || memoryGB >= 8;

  let tier: Tier = 'C';
  if (webgpu && !mobile && roomy) tier = 'A';
  else if (webgpu || (cores ?? 0) >= 4) tier = 'B';

  return {
    webgpu,
    shaderF16,
    adapter: adapterName,
    maxBufferMB,
    memoryGB,
    cores,
    isolated: globalThis.crossOriginIsolated === true,
    mobile,
    tier,
  };
}
