'use client';

// The Studio: precise tools that do exact image maths on VisQuery's studio server (studio/, a
// Python service with no AI models), next to an AI cut-out that runs in the visitor's browser.
//
// Uploads are opt-in per tool: nothing is sent until the visitor ticks "send to the studio server"
// for that tool, and the choice is remembered in this browser only. Set NEXT_PUBLIC_STUDIO_URL at
// build time (for example https://studio.visquery.com); left empty, server features are hidden.

import { useCallback, useSyncExternalStore } from 'react';

export const STUDIO_URL = (process.env.NEXT_PUBLIC_STUDIO_URL ?? '').replace(/\/+$/, '');
export const hasStudio = STUDIO_URL !== '';
export const MAX_UPLOAD_MB = 30;
export const BATCH_MAX_FILES = 30;

export { STUDIO_TOOLS, type StudioTool } from './studio-tools';
import type { StudioTool } from './studio-tools';

// ---- per-tool upload consent ----------------------------------------------------------------

const CONSENT_KEY = (tool: StudioTool) => `studio:upload:${tool}`;
const listeners = new Set<() => void>();

export function useUploadConsent(tool: StudioTool): [boolean, (on: boolean) => void] {
  const subscribe = useCallback((l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
  const value = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(CONSENT_KEY(tool)) === 'yes',
    () => false,
  );
  const set = useCallback(
    (on: boolean) => {
      if (on) localStorage.setItem(CONSENT_KEY(tool), 'yes');
      else localStorage.removeItem(CONSENT_KEY(tool));
      listeners.forEach((l) => l());
    },
    [tool],
  );
  return [value, set];
}

// ---- requests -------------------------------------------------------------------------------

export class StudioError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

async function failure(res: Response): Promise<StudioError> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  const fallback =
    res.status === 429
      ? 'Too many requests from your address. Try again in a few minutes.'
      : res.status === 413
        ? 'That upload is too large.'
        : `The studio server answered ${res.status}.`;
  return new StudioError(body?.error ?? fallback, res.status);
}

async function send(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  if (!hasStudio) throw new StudioError('The studio server is not configured on this site.');
  let res: Response;
  try {
    res = await fetch(`${STUDIO_URL}${path}`, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') throw new StudioError('The studio server took too long. Try a smaller picture.');
    throw new StudioError('Could not reach the studio server. Check your connection and try again.');
  }
  if (!res.ok) throw await failure(res);
  return res;
}

export async function studioJson<T>(path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<T> {
  return (await send(path, init, timeoutMs)).json() as Promise<T>;
}

export async function studioFile(path: string, init: RequestInit = {}, timeoutMs = 120_000): Promise<{ blob: Blob; name: string; note: string | null }> {
  const res = await send(path, init, timeoutMs);
  const disp = res.headers.get('content-disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(disp)?.[1] ?? 'download';
  return { blob: await res.blob(), name, note: res.headers.get('x-studio-note') };
}

export function checkUpload(file: File): string | null {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|avif|tiff?)$/i.test(file.name)) return `"${file.name}" is not a picture.`;
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return `"${file.name}" is larger than ${MAX_UPLOAD_MB} MB.`;
  return null;
}

/** Save a blob under a name, as a download. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const stem = (name: string) =>
  name
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60) || 'picture';

export const formatBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// ---- crops (mirrors studio/app/export.py, so the overlays show exactly what the server cuts) --

export const CROP_PRESETS: { id: string; name: string; width: number; use: string }[] = [
  { id: '1:1', name: 'Square', width: 1080, use: 'Feeds, avatars' },
  { id: '4:5', name: 'Portrait', width: 1080, use: 'Instagram feed' },
  { id: '3:2', name: 'Classic', width: 1800, use: 'Web, print' },
  { id: '16:9', name: 'Wide', width: 1920, use: 'Slides, video, web heroes' },
  { id: '9:16', name: 'Story', width: 1080, use: 'Stories, Reels, TikTok' },
  { id: '3:1', name: 'Banner', width: 1500, use: 'X and LinkedIn headers' },
  { id: 'original', name: 'Original ratio', width: 2400, use: 'Resized, not cropped' },
];

export function ratioOf(id: string, w: number, h: number) {
  if (id === 'original') return w / h;
  const [a, b] = id.split(':').map(Number);
  return a / b;
}

/** The largest `ratio` box inside w x h, centred on focus (0..1 each) where the edges allow. Same as crop_box in Python. */
export function cropBox(w: number, h: number, ratio: number, focus: [number, number] = [0.5, 0.5]): [number, number, number, number] {
  let cw: number;
  let ch: number;
  if (w / h > ratio) {
    ch = h;
    cw = Math.min(w, pyRound(h * ratio));
  } else {
    cw = w;
    ch = Math.min(h, pyRound(w / ratio));
  }
  const fx = Math.min(1, Math.max(0, focus[0])) * w;
  const fy = Math.min(1, Math.max(0, focus[1])) * h;
  const x = Math.min(Math.max(pyRound(fx - cw / 2), 0), w - cw);
  const y = Math.min(Math.max(pyRound(fy - ch / 2), 0), h - ch);
  return [x, y, cw, ch];
}

/** Python's round(): halves go to the even neighbour. */
function pyRound(v: number) {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
