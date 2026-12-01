// VisQuery API: the few things a static page cannot do. The tools themselves run in the visitor's
// browser and never call this service.
//
//   GET  /health  which features are on
//   POST /plan    { brief } -> Plan, written by the Ollama model, keyword planner as fallback
//   GET  /radar   newest arXiv papers for the Research Radar (daily, with snapshot fallback)
//
// Runs as one small container (see server/Dockerfile and docker-compose.yml).

import { serve, type HttpBindings } from '@hono/node-server';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { localPlan } from '@/lib/planner';
import { modelPlan, plannerEnabled, plannerModel } from './planner';
import { radarFeed } from './radar';
import { allow, clientKey } from './rate-limit';

const PORT = Number(process.env.PORT ?? 8080);
const MAX_BRIEF = 800;
const PLAN_LIMIT = Number(process.env.PLAN_LIMIT ?? 8);
const PLAN_WINDOW_MS = 10 * 60_000;
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'https://visquery.com,https://www.visquery.com,http://localhost:3100,http://localhost:3101')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const app = new Hono<{ Bindings: HttpBindings }>();

app.use('*', secureHeaders({ crossOriginResourcePolicy: 'cross-origin' }));
app.use('*', cors({ origin: ORIGINS, allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type'], maxAge: 86400 }));

app.get('/health', (c) =>
  c.json({
    ok: true,
    planner: plannerEnabled() ? 'model' : 'local',
    model: plannerEnabled() ? plannerModel() : null,
    radar: 'live, with snapshot fallback',
    time: new Date().toISOString(),
  }),
);

app.post('/plan', bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.json({ error: 'That brief is too long.' }, 413) }), async (c) => {
  let body: { brief?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Send JSON: { "brief": "..." }' }, 400);
  }
  const brief = body?.brief;
  if (typeof brief !== 'string' || !brief.trim()) return c.json({ error: 'Describe the job in a sentence or two.' }, 400);
  const text = brief.trim().slice(0, MAX_BRIEF);

  if (!plannerEnabled()) return c.json(localPlan(text));

  const gate = allow(clientKey(c.req.raw.headers, c.env.incoming.socket.remoteAddress), PLAN_LIMIT, PLAN_WINDOW_MS);
  if (!gate.ok) {
    c.header('Retry-After', String(gate.retryAfter));
    return c.json({ ...localPlan(text), note: `Detailed planning is paused for ${Math.ceil(gate.retryAfter / 60)} min, so this is the quick plan.` });
  }
  const started = Date.now();
  try {
    const plan = await modelPlan(text);
    console.log(`[plan] ${plan.steps.length} steps in ${Date.now() - started} ms`);
    return c.json(plan);
  } catch (err) {
    console.error(`[plan] falling back after ${Date.now() - started} ms:`, err instanceof Error ? err.message : err);
    return c.json({ ...localPlan(text), note: 'Detailed planning is unavailable right now, so this is the quick plan.' });
  }
});

app.get('/radar', async (c) => {
  const feed = await radarFeed();
  c.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  return c.json(feed);
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  console.error('[api]', err);
  return c.json({ error: 'Something went wrong on the server.' }, 500);
});

const server = serve({ fetch: app.fetch, port: PORT, hostname: '0.0.0.0' }, (info) => {
  console.log(`[api] listening on :${info.port}; planner ${plannerEnabled() ? `ollama ${plannerModel()}` : 'local keywords'}`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
