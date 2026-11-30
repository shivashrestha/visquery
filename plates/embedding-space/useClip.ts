'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClipRequest, ClipResponse, ClipVariant } from './protocol';

export type ClipStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface ClipTimings {
  loadMs?: number;
  imageMs?: number;
  textMs?: number;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/** Owns the CLIP worker and turns its messages into promises. */
export function useClip() {
  const worker = useRef<Worker | null>(null);
  const pending = useRef(new Map<string, Pending>());
  const seq = useRef(0);
  const [status, setStatus] = useState<ClipStatus>('idle');
  const [variant, setVariant] = useState<ClipVariant | null>(null);
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [timings, setTimings] = useState<ClipTimings>({});

  useEffect(() => () => worker.current?.terminate(), []);

  const onMessage = useCallback((e: MessageEvent<ClipResponse>) => {
    const msg = e.data;
    switch (msg.type) {
      case 'progress':
        setProgress({ loaded: msg.loaded, total: msg.total });
        break;
      case 'ready':
        setStatus('ready');
        setTimings((t) => ({ ...t, loadMs: msg.loadMs }));
        break;
      case 'image':
        setTimings((t) => ({ ...t, imageMs: msg.ms }));
        pending.current.get(msg.id)?.resolve(msg.vector);
        pending.current.delete(msg.id);
        break;
      case 'texts':
        setTimings((t) => ({ ...t, textMs: msg.ms }));
        pending.current.get(msg.id)?.resolve(msg.vectors);
        pending.current.delete(msg.id);
        break;
      case 'error':
        if (msg.id && pending.current.has(msg.id)) {
          pending.current.get(msg.id)!.reject(new Error(msg.message));
          pending.current.delete(msg.id);
        } else {
          setStatus('error');
          setError(msg.message);
        }
        break;
    }
  }, []);

  const load = useCallback(
    (v: ClipVariant) => {
      worker.current?.terminate();
      pending.current.clear();
      const w = new Worker(new URL('./clip.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = onMessage;
      w.onerror = (ev) => {
        setStatus('error');
        setError(ev.message || 'The model worker crashed.');
      };
      worker.current = w;
      setVariant(v);
      setStatus('loading');
      setError(null);
      setProgress({ loaded: 0, total: 0 });
      w.postMessage({ type: 'load', variant: v } satisfies ClipRequest);
    },
    [onMessage],
  );

  const request = useCallback(<T,>(msg: ClipRequest & { id: string }): Promise<T> => {
    const w = worker.current;
    if (!w) return Promise.reject(new Error('Model not loaded'));
    return new Promise<T>((resolve, reject) => {
      pending.current.set(msg.id, { resolve: resolve as (v: unknown) => void, reject });
      w.postMessage(msg);
    });
  }, []);

  const embedImage = useCallback(
    (url: string) => request<Float32Array>({ type: 'image', id: `i${seq.current++}`, url }),
    [request],
  );
  const embedTexts = useCallback(
    (texts: string[]) => request<Float32Array[]>({ type: 'texts', id: `t${seq.current++}`, texts }),
    [request],
  );

  return { status, variant, progress, error, timings, load, embedImage, embedTexts };
}
