'use client';

// Shown once a plate's model is running: which variant is loaded, and a way to change it.
// Switching stores the new choice and reloads the page, which is the only reliable way to free
// a WebGPU or WASM session. "Your picture" lives in IndexedDB, so it survives the reload.

import type { GateOption } from '@/components/ModelGate';

export default function ModelSwitch({
  storageKey,
  current,
  options,
}: {
  storageKey: string;
  current: string | null;
  options: GateOption[];
}) {
  const active = options.find((o) => o.key === current);
  const others = options.filter((o) => o.key !== current);
  const remembered = typeof window !== 'undefined' && localStorage.getItem(storageKey) === current;

  const switchTo = (key: string) => {
    localStorage.setItem(storageKey, key);
    location.reload();
  };
  const askEachTime = () => {
    localStorage.removeItem(storageKey);
    location.reload();
  };

  if (!active) return null;
  return (
    <div className="model-switch" role="group" aria-label="Model in use">
      <span className="model-switch-dot" aria-hidden="true" />
      <p>
        Running <b>{active.title}</b>
        <span className="muted"> ({active.detail})</span>
        {remembered && <span className="muted">. Loads automatically on this device.</span>}
      </p>
      <div className="model-switch-actions">
        {others.map((o) => (
          <button key={o.key} type="button" className="btn ghost btn-sm" onClick={() => switchTo(o.key)}>
            Switch to {o.title}
          </button>
        ))}
        <button type="button" className="link-btn" onClick={askEachTime}>
          {remembered ? 'Ask me each time' : 'Choose again'}
        </button>
      </div>
    </div>
  );
}
