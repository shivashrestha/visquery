import { NextRequest, NextResponse } from 'next/server';
import { BACKEND_URL, requireStudio } from '@/lib/studio-proxy';

export const runtime = 'nodejs';

// Backend route is DELETE /api/images/bulk with a JSON body — proxied as POST
// here since some browsers/proxies strip bodies from DELETE requests.
export async function POST(req: NextRequest) {
  const gate = requireStudio(req);
  if (gate instanceof NextResponse) return gate;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  try {
    const res = await fetch(`${BACKEND_URL}/api/images/bulk`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Owner': gate.user.sub },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    let data: unknown = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = { error: raw }; }
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Backend unreachable' },
      { status: 502 },
    );
  }
}
