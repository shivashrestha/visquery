// A small fixed-window rate limit per client address, kept in memory (one container, so one
// window per address). It keeps one script from tying up the Ollama server.

const windows = new Map<string, { start: number; count: number }>();

/**
 * The caller's address. Behind a reverse proxy (TRUST_PROXY=1) that is the first X-Forwarded-For
 * hop; otherwise the socket's own address, since a direct caller could forge the header.
 */
export function clientKey(headers: Headers, socketAddress: string | undefined): string {
  if (process.env.TRUST_PROXY === '1') {
    const fwd = headers.get('x-forwarded-for');
    const ip = fwd ? fwd.split(',')[0] : headers.get('x-real-ip');
    if (ip?.trim()) return ip.trim();
  }
  return socketAddress || 'unknown';
}

export function allow(key: string, limit: number, windowMs: number): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 5000) {
      for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
    }
    return { ok: true, retryAfter: 0 };
  }
  if (w.count >= limit) return { ok: false, retryAfter: Math.ceil((w.start + windowMs - now) / 1000) };
  w.count++;
  return { ok: true, retryAfter: 0 };
}
