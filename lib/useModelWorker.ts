'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type WorkerStatus = 'idle' | 'loading' | 'ready' | 'error';

type Base = { type: string };
type Progress = { type: 'progress'; loaded: number; total: number };
type Ready = { type: 'ready'; loadMs: number };
type Failure = { type: 'error'; id?: string; message: string };
/** Omit that keeps a union a union, so each request variant keeps its own fields. */
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> & { id?: string } : never;

/**
 * Owns one model worker. The worker answers a `load` request with `progress`
 * messages then `ready`; every other request carries an `id` and is answered by
 * a message with the same `id`, which resolves the promise `request` returned.
 * Messages flagged `partial: true` (progress, streamed tokens) do not resolve
 * anything; they go to `onPartial` instead.
 */
export function useModelWorker<Req extends Base, Res extends Base>(
  factory: () => Worker,
  onPartial?: (m: Res) => void,
) {
  const partialRef = useRef(onPartial);
  partialRef.current = onPartial;
  const worker = useRef<Worker | null>(null);
  const pending = useRef(new Map<string, { resolve: (m: Res) => void; reject: (e: Error) => void }>());
  const seq = useRef(0);
  const [status, setStatus] = useState<WorkerStatus>('idle');
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null);

  /** The last load request, replayed if React tears the component down and remounts it (StrictMode in dev). */
  const lastLoad = useRef<Req | null>(null);

  const load = useCallback(
    (msg: Req) => {
      lastLoad.current = msg;
      worker.current?.terminate();
      pending.current.clear();
      const w = factory();
      w.onmessage = (e: MessageEvent<Res | Progress | Ready | Failure>) => {
        const m = e.data;
        if (m.type === 'progress') setProgress({ loaded: (m as Progress).loaded, total: (m as Progress).total });
        else if (m.type === 'ready') {
          setLoadMs((m as Ready).loadMs);
          setStatus('ready');
        } else if (m.type === 'error') {
          const f = m as Failure;
          const p = f.id ? pending.current.get(f.id) : undefined;
          if (p) {
            p.reject(new Error(f.message));
            pending.current.delete(f.id!);
          } else {
            setStatus('error');
            setError(f.message);
          }
        } else if ((m as { partial?: boolean }).partial) {
          partialRef.current?.(m as Res);
        } else {
          const id = (m as { id?: string }).id;
          if (id && pending.current.has(id)) {
            pending.current.get(id)!.resolve(m as Res);
            pending.current.delete(id);
          }
        }
      };
      w.onerror = (ev) => {
        setStatus('error');
        setError(ev.message || 'The model worker crashed.');
      };
      worker.current = w;
      setStatus('loading');
      setError(null);
      setProgress({ loaded: 0, total: 0 });
      w.postMessage(msg);
    },
    [factory],
  );

  useEffect(() => {
    if (!worker.current && lastLoad.current) load(lastLoad.current);
    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, [load]);

  const request = useCallback(<T extends Res>(msg: WithoutId<Req>): Promise<T> => {
    const w = worker.current;
    if (!w) return Promise.reject(new Error('Model not loaded'));
    const id = msg.id ?? `r${seq.current++}`;
    return new Promise<T>((resolve, reject) => {
      pending.current.set(id, { resolve: resolve as (m: Res) => void, reject });
      w.postMessage({ ...msg, id });
    });
  }, []);

  return { status, progress, error, loadMs, load, request };
}
