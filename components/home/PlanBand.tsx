'use client';

// "Have a brief?": paste the job as you would write it to a retoucher, get the tools in order,
// with what each one is for and what to check. Same planner as the ⌘K palette.

import { useState } from 'react';
import PlanView from '@/components/plan/PlanView';
import { usePlan, usePlannerMode } from '@/components/plan/usePlan';

const EXAMPLES = [
  'Cut out 40 sneaker product shots for the launch page and write alt text for each',
  'Pull window details from site photos and find matching precedents',
  'Add a parallax depth move to a still for the campaign teaser',
];

export default function PlanBand() {
  const [brief, setBrief] = useState('');
  const [asked, setAsked] = useState('');
  const { plan, refining, error, run } = usePlan();
  const mode = usePlannerMode();

  const submit = (text: string) => {
    const t = text.trim();
    if (!t) return;
    setBrief(t);
    setAsked(t);
    void run(t);
  };

  return (
    <section id="plan" className="home-band" aria-labelledby="plan-title">
      <div className="band-head">
        <h2 id="plan-title">Have a brief? Get the tools in order.</h2>
        <p>
          Describe the job the way you would to a retoucher. You get the tools to use, in order, and what to check in each
          before the work goes out.
        </p>
      </div>
      <div className="plan-band">
        <form
          className="plan-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit(brief);
          }}
        >
          <label htmlFor="brief" className="sr-only">
            Your brief
          </label>
          <textarea
            id="brief"
            className="field plan-input"
            rows={4}
            maxLength={800}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit(brief);
              }
            }}
            placeholder="For example: product cut-outs on a key-green backdrop, a depth pass for the hero, and alt text we can trust"
          />
          <div className="plan-form-row">
            <button type="submit" className="btn" disabled={!brief.trim() || (refining && brief.trim() === asked)}>
              {refining && brief.trim() === asked ? 'Writing the plan…' : 'Plan the job'}
            </button>
            <span className="small muted">
              {mode === 'model'
                ? 'An open model on VisQuery’s own server reads the text of your brief. Your pictures are never sent.'
                : 'Matched from the words in your brief. Nothing leaves this site.'}
            </span>
          </div>
          <div className="plan-examples" aria-label="Example briefs">
            {EXAMPLES.map((ex) => (
              <button key={ex} type="button" className="chip" onClick={() => submit(ex)}>
                {ex}
              </button>
            ))}
          </div>
        </form>
        <div className="plan-out" aria-live="polite">
          {error && <p className="bad small">{error}</p>}
          {plan && <PlanView brief={asked} plan={plan} refining={refining} />}
          {!plan && !error && (
            <div className="plan-empty">
              <p>Your plan appears here: each step links to its tool, and every tool keeps your picture.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
