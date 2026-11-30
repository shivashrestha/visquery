import { NextRequest, NextResponse } from 'next/server';
import { BACKEND_URL, requireStudio } from '@/lib/studio-proxy';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const gate = requireStudio(req);
  if (gate instanceof NextResponse) return gate;
  try {
    const res = await fetch(`${BACKEND_URL}/api/collections`, {
      headers: { 'X-Studio-Owner': gate.user.sub },
      cache: 'no-store',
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
    const res = await fetch(`${BACKEND_URL}/api/collections`, {
      method: 'POST',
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
