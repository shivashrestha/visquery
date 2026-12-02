'use client';

// A planned job: ordered steps, each linking to its tool, with why and what to check.

import Link from 'next/link';
import { useState } from 'react';
import { getPlate } from '@/lib/plates';
import { planToMarkdown, type PlanResult } from './usePlan';

interface Props {
  brief: string;
  plan: PlanResult;
  /** The model is still writing a better plan; this one is the quick keyword plan. */
  refining?: boolean;
  onNavigate?: () => void;
}

export default function PlanView({ brief, plan, refining = false, onNavigate }: Props) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(planToMarkdown(brief, plan));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked: the plan stays on screen */
    }
  };
  return (
    <div className="plan" data-refining={refining || undefined} aria-busy={refining}>
      <div className="plan-head">
        <p className="plan-summary">{plan.summary}</p>
        <button type="button" className="btn ghost btn-sm" onClick={copy}>
          {copied ? 'Copied' : 'Copy plan'}
        </button>
      </div>
      <ol className="plan-steps">
        {plan.steps.map((s, i) => (
          <li key={s.slug} data-verb={getPlate(s.slug).verb}>
            <span className="plan-no tnum">{i + 1}</span>
            <div>
              <Link href={`/plates/${s.slug}`} className="plan-task" onClick={onNavigate}>
                {s.task}
              </Link>
              <p>{s.why}</p>
              <p className="plan-check">
                <b>Check:</b> {s.check}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {plan.gaps.length > 0 && (
        <div className="plan-gaps">
          <b>Not covered here</b>
          <ul>
            {plan.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="plan-source" role="status">
        {refining ? (
          <>
            <i className="plan-spinner" aria-hidden="true" />
            Quick plan from the words in your brief. A detailed plan is being written on VisQuery&rsquo;s server and
            replaces this one when it is ready (usually under half a minute).
          </>
        ) : (
          (plan.note ??
          (plan.source === 'model'
            ? 'Planned by an open language model on VisQuery’s server, from the text of your brief.'
            : 'Quick plan, matched from the words in your brief.'))
        )}
      </p>
    </div>
  );
}
