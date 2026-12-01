// Where the VisQuery API lives (server/, a Docker service on the VPS). Set NEXT_PUBLIC_API_URL at
// build time, for example https://api.visquery.com. Left empty, the site runs fully static: plans
// come from the keyword planner in the browser and the Research Radar uses its bundled snapshot.

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/+$/, '');

export const hasApi = API_URL !== '';

/** GET or POST JSON against the API, with a timeout. Rejects on network errors and non-2xx. */
export async function api<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 15_000, ...rest } = init;
  const res = await fetch(`${API_URL}${path}`, { ...rest, signal: rest.signal ?? AbortSignal.timeout(timeoutMs) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((body as { error?: string }).error ?? `API ${res.status}`), { status: res.status });
  return body as T;
}
