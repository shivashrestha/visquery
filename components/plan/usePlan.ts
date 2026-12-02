'use client';

// Plan a job. The keyword plan appears at once, in the browser; when the API has a model
// (Ollama on the VPS), its plan replaces the quick one as soon as it is written, which on a CPU
// server takes 10 to 40 seconds. If the API is not set up or does not answer, the quick plan stays.

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, hasApi } from '@/lib/api';
import { TOOLS, localPlan, stepFor, type Plan } from '@/lib/planner';

export type PlanResult = Plan & { note?: string };
export type PlannerMode = 'model' | 'local';

let modeCache: Promise<PlannerMode> | null = null;

// The API may run a newer or older tool list than this page: keep only the steps this page can link
// to, and take each step's page and colour from this page's own registry.
const known = new Set(TOOLS.map((t) => t.slug));

/** Whether a language model writes plans (the brief's text goes to VisQuery's server) or keywords do. */
export function usePlannerMode() {
  const [mode, setMode] = useState<PlannerMode | null>(hasApi ? null : 'local');
  useEffect(() => {
    if (!hasApi) return;
    modeCache ??= api<{ planner?: string }>('/health', { timeoutMs: 6000 })
      .then((h) => (h.planner === 'model' ? 'model' : 'local') as PlannerMode)
      .catch(() => 'local' as const);
    let alive = true;
    modeCache.then((m) => alive && setMode(m));
    return () => {
      alive = false;
    };
  }, []);
  return mode;
}

export function usePlan() {
  const [plan, setPlan] = useState<PlanResult | null>(null);
  /** True while the model is writing a better plan than the one on screen. */
  const [refining, setRefining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const abort = useRef<AbortController | null>(null);

  const run = useCallback(async (brief: string) => {
    const id = ++seq.current;
    abort.current?.abort();
    setError(null);
    setPlan(localPlan(brief));
    const mode = hasApi ? await (modeCache ?? Promise.resolve<PlannerMode>('model')) : 'local';
    if (mode !== 'model' || id !== seq.current) return;

    const ctrl = new AbortController();
    abort.current = ctrl;
    const timer = window.setTimeout(() => ctrl.abort(), 70_000);
    setRefining(true);
    try {
      const next = await api<PlanResult>('/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brief }),
        signal: ctrl.signal,
      });
      const steps = (next.steps ?? []).filter((s) => known.has(s.slug)).map((s) => stepFor(s.slug, s.why, s.check));
      if (id === seq.current && steps.length) setPlan({ ...next, steps });
    } catch (err) {
      if (id !== seq.current) return;
      const status = (err as { status?: number }).status;
      if (status === 400 || status === 413) setError((err as Error).message);
      else setPlan((p) => p && { ...p, note: 'The detailed planner did not answer, so this is the quick plan.' });
    } finally {
      window.clearTimeout(timer);
      if (id === seq.current) setRefining(false);
    }
  }, []);

  const reset = useCallback(() => {
    seq.current++;
    abort.current?.abort();
    setPlan(null);
    setRefining(false);
    setError(null);
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  return { plan, refining, error, run, reset };
}

/** The plan as Markdown, for pasting into a brief or a ticket. */
export function planToMarkdown(brief: string, plan: Plan): string {
  const lines = [`**Brief:** ${brief}`, '', plan.summary, ''];
  plan.steps.forEach((s, i) => {
    lines.push(`${i + 1}. **${s.task}** (https://visquery.com${s.href})`, `   ${s.why}`, `   Check: ${s.check}`);
  });
  if (plan.gaps.length) lines.push('', '**Not covered:**', ...plan.gaps.map((g) => `- ${g}`));
  return lines.join('\n');
}
