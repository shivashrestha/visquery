'use client';

// "Your picture": one photo the visitor brings once, used by every tool.
//
// It is kept in this browser's IndexedDB (never uploaded) so it survives moving between pages,
// and mirrored in memory as an object URL for drawing. Tools pick it up through <Dropzone>,
// the home page and the masthead read it with usePicture().

import { useSyncExternalStore } from 'react';

export interface Picture {
  url: string;
  name: string;
  file: File;
}

const DB = 'visquery';
const STORE = 'picture';
const KEY = 'current';

let current: Picture | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = run(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function setCurrent(file: File | null) {
  if (current) URL.revokeObjectURL(current.url);
  current = file ? { file, name: file.name.replace(/\.[^.]+$/, '') || 'Your picture', url: URL.createObjectURL(file) } : null;
  emit();
}

async function hydrate() {
  if (loaded || typeof indexedDB === 'undefined') return;
  loaded = true;
  try {
    const stored = await idb<{ blob: Blob; name: string } | undefined>('readonly', (s) => s.get(KEY));
    if (stored && !current) setCurrent(new File([stored.blob], stored.name, { type: stored.blob.type }));
  } catch {
    // Private mode or storage disabled: the picture simply lasts for this page.
  }
}

/** Keep a picture for every tool. Large photos are scaled to 1600 px first. */
export async function setPicture(file: File) {
  const small = await shrink(file, 1600);
  setCurrent(small);
  try {
    await idb('readwrite', (s) => s.put({ blob: small, name: small.name }, KEY));
  } catch {
    /* memory only */
  }
}

export async function clearPicture() {
  setCurrent(null);
  try {
    await idb('readwrite', (s) => s.delete(KEY));
  } catch {
    /* nothing stored */
  }
}

export function getPicture() {
  return current;
}

function subscribe(l: () => void) {
  listeners.add(l);
  void hydrate();
  return () => listeners.delete(l);
}

export function usePicture(): Picture | null {
  return useSyncExternalStore(subscribe, getPicture, () => null);
}

async function shrink(file: File, maxSide: number): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.type === 'image/jpeg') {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not read this image'))), 'image/jpeg', 0.9),
  );
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
}
