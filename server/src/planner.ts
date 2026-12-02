// Ask a language model on our own Ollama server to plan a job across VisQuery's tools. One
// structured-output call (Ollama's `format` takes a JSON schema): the model sees the tool catalogue
// and the brief (text only, never a picture) and returns ordered steps. The server runs on CPU, so
// every output token costs time: the model writes only the order, a short "why" per step and the
// gaps, and the "check" for each step comes from the hand-written hints in lib/planner.ts. Small
// models drift, so everything it returns is validated against the registry again here.
//
// Env: OLLAMA_BASE_URL (required to switch this on), OLLAMA_API_KEY (Bearer token, if the Ollama
// server sits behind one), OLLAMA_PLAN_MODEL (default gemma4:e2b).

import { TOOLS, catalogue, localPlan, stepFor, type Plan } from '@/lib/planner';

const DEFAULT_MODEL = 'gemma4:e2b';
// A cold model load plus generation on CPU can take most of this.
const TIMEOUT_MS = 55_000;

const SYSTEM = `You plan jobs for VisQuery, a set of free tools for pictures. The visitors are art directors, designers and photographers. Tools whose page starts with /plates/ run AI models in the visitor's browser; tools whose page starts with /studio/ are precise finishing tools (exact colours, crops for each channel, a brush-fixed cut-out, batches).

Given a brief, choose the tools that do real work toward it and put them in the order the work should flow (usually: organise or select, then cut out, then depth or 3D, then describe, then colours, then crops and exports last). Use between 1 and 5 tools; never add a tool that does not serve the brief. For colours, palettes or swatches use studio-palette; for crops, sizes or exports for channels use studio-export; for many pictures at once use studio-batch.

For each step write "why": one short sentence (at most 18 words), in the brief's own terms, on what this tool does for this job.

If part of the brief needs something none of the tools can do (for example making new images from text, video, upscaling, inpainting, layout), list it in "gaps" as one short sentence each. Never pretend a tool covers it. If everything is covered, "gaps" is an empty list.

"summary" is one short sentence describing the plan. Plain, direct English, no markdown, no marketing words. Use only the tool slugs listed below.

The tools:
${catalogue()}`;

const SCHEMA = {
  type: 'object',
  required: ['summary', 'steps', 'gaps'],
  properties: {
    summary: { type: 'string' },
    steps: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        required: ['slug', 'why'],
        properties: {
          slug: { type: 'string', enum: TOOLS.map((t) => t.slug) },
          why: { type: 'string' },
        },
      },
    },
    gaps: { type: 'array', maxItems: 4, items: { type: 'string' } },
  },
};

interface Raw {
  summary?: unknown;
  steps?: { slug?: unknown; why?: unknown }[];
  gaps?: unknown[];
}

const base = () => process.env.OLLAMA_BASE_URL?.replace(/\/+$/, '') ?? '';
export const plannerModel = () => process.env.OLLAMA_PLAN_MODEL || DEFAULT_MODEL;
export const plannerEnabled = () => Boolean(base());

// Plain text only: small models like to add markdown emphasis.
const str = (v: unknown) => (typeof v === 'string' ? v.replace(/[*_`#]+/g, '').replace(/\s+/g, ' ').trim() : '');

const STOP = new Set(['there', 'tool', 'tools', 'available', 'here', 'this', 'that', 'with', 'from', 'your', 'create', 'make', 'into', 'cannot', 'none', 'only', 'yet']);
const topics = (s: string) => new Set(s.toLowerCase().match(/[a-z]{4,}/g)?.filter((w) => !STOP.has(w)) ?? []);

export async function modelPlan(brief: string): Promise<Plan> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${process.env.OLLAMA_API_KEY}`;

  const res = await fetch(`${base()}/api/chat`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: 'no-store',
    body: JSON.stringify({
      model: plannerModel(),
      stream: false,
      think: false,
      format: SCHEMA,
      keep_alive: '30m',
      options: { temperature: 0.2, num_ctx: 4096, num_predict: 450 },
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `Brief:\n${brief}` },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const body = (await res.json()) as { message?: { content?: string }; done_reason?: string };
  if (body.done_reason === 'length') throw new Error('The plan was cut off');
  const raw = JSON.parse(body.message?.content ?? '') as Raw;

  const known = new Set(TOOLS.map((t) => t.slug));
  const seen = new Set<string>();
  const fallback = localPlan(brief);
  const steps = (Array.isArray(raw.steps) ? raw.steps : [])
    .map((s) => ({ slug: str(s?.slug), why: str(s?.why) }))
    .filter((s) => {
      if (!known.has(s.slug) || seen.has(s.slug)) return false;
      seen.add(s.slug);
      return true;
    })
    .slice(0, 5)
    // stepFor adds the hand-written check, and fills "why" if the model left it empty.
    .map((s) => stepFor(s.slug, s.why));
  if (!steps.length) throw new Error('The plan named no tools');

  // The keyword planner's gaps are hand-written and reliable, so they come first; a gap from the
  // model is kept only when it is about something they do not already mention.
  const gaps = [...fallback.gaps];
  const covered = topics(gaps.join(' '));
  for (const g of (Array.isArray(raw.gaps) ? raw.gaps : []).map(str).filter(Boolean)) {
    const t = topics(g);
    if (![...t].some((w) => covered.has(w))) {
      gaps.push(g);
      t.forEach((w) => covered.add(w));
    }
  }

  return {
    source: 'model',
    summary: str(raw.summary) || fallback.summary,
    steps,
    gaps: gaps.slice(0, 4),
  };
}
