'use client';

// Consent step shared by every plate: say what will download, how big it is,
// and where it runs, before fetching a single byte of weights. The choice can be remembered
// (it then loads straight away on the next visit), and a remembered load can be cancelled.

import Link from 'next/link';
import { useState } from 'react';

export interface GateOption {
  key: string;
  title: string;
  /** Short spec line, e.g. "fp16 · GPU · about 250 MB". */
  detail: string;
  note: string;
}

export default function ModelGate(props: {
  intro: React.ReactNode;
  options: GateOption[];
  choice: string | null;
  onChoose: (key: string) => void;
  onStart: () => void;
  status: 'idle' | 'loading' | 'ready' | 'error';
  progress: { loaded: number; total: number };
  error: string | null;
  checking: boolean;
  /** localStorage key the plate saves its choice under. */
  storageKey?: string;
}) {
  const { intro, options, choice, onChoose, onStart, status, progress, error, checking, storageKey } = props;
  const [remember, setRemember] = useState(true);
  const start = () => {
    onStart();
    // The plate saves the choice in onStart; drop it again if the visitor asked us not to.
    if (storageKey && !remember) localStorage.removeItem(storageKey);
  };
  const cancel = () => {
    if (storageKey) localStorage.removeItem(storageKey);
    location.reload();
  };
  if (checking) return <p className="muted">Checking what your device can run…</p>;
  const loading = status === 'loading';
  const frac = progress.total ? progress.loaded / progress.total : 0;
  return (
    <div className="gate panel">
      <div className="prose">{intro}</div>
      <div className="variants">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            className="variant"
            aria-pressed={choice === o.key}
            onClick={() => onChoose(o.key)}
            disabled={loading}
          >
            <b>{o.title}</b>
            <span className="label">{o.detail}</span>
            <span className="small muted">{o.note}</span>
          </button>
        ))}
      </div>
      {loading ? (
        <div style={{ display: 'grid', gap: '0.4rem' }}>
          <div className="progress">
            <i style={{ width: `${Math.round(frac * 100)}%` }} />
          </div>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="label">
              {progress.total
                ? `${(progress.loaded / 1048576).toFixed(0)} of ${(progress.total / 1048576).toFixed(0)} MB`
                : 'Starting…'}
            </span>
            {storageKey && (
              <button type="button" className="link-btn small" onClick={cancel}>
                Cancel and choose again
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="row">
          <button type="button" className="btn" onClick={start} disabled={!choice}>
            Load model
          </button>
          {storageKey && (
            <label className="remember">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember my choice on this device
            </label>
          )}
          {error && <span className="small bad">Could not load: {error}</span>}
        </div>
      )}
      <p className="small muted">
        The model runs on your device. Its files are kept in your browser&rsquo;s cache so the next visit is fast;{' '}
        <Link href="/cookies">see how to remove them</Link>.
      </p>
    </div>
  );
}
