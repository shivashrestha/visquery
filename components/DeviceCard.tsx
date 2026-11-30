'use client';

import { useEffect, useState } from 'react';
import { detectDevice, TIER_NOTES, type DeviceReport } from '@/lib/device';

export function useDevice(): DeviceReport | null {
  const [report, setReport] = useState<DeviceReport | null>(null);
  useEffect(() => {
    let alive = true;
    detectDevice().then((r) => alive && setReport(r));
    return () => {
      alive = false;
    };
  }, []);
  return report;
}

export default function DeviceCard() {
  const d = useDevice();
  if (!d) {
    return (
      <div className="device">
        <div className="device-tier">…</div>
        <div className="muted small">Checking what your device can run…</div>
      </div>
    );
  }
  return (
    <div className="device">
      <div className="device-tier" aria-label={`Tier ${d.tier}`}>
        {d.tier}
      </div>
      <div>
        <b className="device-name">Tier {d.tier}</b>
        <div className="small" style={{ marginTop: '0.3rem' }}>
          {TIER_NOTES[d.tier]}
        </div>
        <dl>
          <div>
            <dt>WebGPU</dt>
            <dd>{d.webgpu ? 'available' : 'not available'}</dd>
          </div>
          <div>
            <dt>Half precision</dt>
            <dd>{d.shaderF16 ? 'shader-f16' : 'no'}</dd>
          </div>
          {d.adapter && (
            <div>
              <dt>GPU</dt>
              <dd>{d.adapter}</dd>
            </div>
          )}
          {d.maxBufferMB !== undefined && (
            <div>
              <dt>Max GPU buffer</dt>
              <dd>{d.maxBufferMB} MB</dd>
            </div>
          )}
          <div>
            <dt>CPU threads</dt>
            <dd>
              {d.cores ?? '?'} {d.isolated ? ', multi-thread WASM' : ', single-thread WASM'}
            </dd>
          </div>
          {d.memoryGB !== undefined && (
            <div>
              <dt>Memory hint</dt>
              <dd>{d.memoryGB} GB or more</dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  );
}
