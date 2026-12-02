'use client';

// ⌘K / Ctrl+K (or "/"): jump to any tool by typing what you want to do, or describe a whole job
// and get a plan across the tools. Opened from the header, from anywhere with the shortcut, or by
// dispatching `openPalette(query)`.

import { AnimatePresence, motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PLATES } from '@/lib/plates';
import { scoreTools } from '@/lib/planner';
import { getVerb } from '@/lib/verbs';
import PlanView from './PlanView';
import { usePlan, usePlannerMode } from './usePlan';

const EVENT = 'vq:palette';
const EASE = [0.22, 1, 0.36, 1] as const;

export function openPalette(query = '') {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { query } }));
}

type Item = { kind: 'tool'; slug: string } | { kind: 'plan' };

const words = (q: string) => q.trim().split(/\s+/).filter(Boolean).length;

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [planned, setPlanned] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const router = useRouter();
  const { plan, refining, error, run, reset } = usePlan();
  const mode = usePlannerMode();

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const q = (e as CustomEvent<{ query?: string }>).detail?.query ?? '';
      setQuery(q);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener(EVENT, onOpen);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(EVENT, onOpen);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setPlanned(null);
      reset();
      return;
    }
    // Focus returns to whatever opened the palette when it closes.
    const opener = document.activeElement as HTMLElement | null;
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = '';
      opener?.focus?.();
    };
  }, [open, reset]);

  // Tools that match the words typed (task, title, kicker and the planner's keywords), best first.
  const items: Item[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return PLATES.map((p) => ({ kind: 'tool' as const, slug: p.slug }));
    const scores = new Map(scoreTools(q).map((s) => [s.slug, s.score]));
    const ranked = PLATES.map((p) => {
      const hay = `${p.task} ${p.title} ${p.kicker} ${p.models.join(' ')}`.toLowerCase();
      const text = q.split(/\s+/).every((w) => hay.includes(w)) ? 5 : 0;
      return { slug: p.slug, score: text + (scores.get(p.slug) ?? 0) };
    })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((r) => ({ kind: 'tool' as const, slug: r.slug }));
    // A few words or more reads as a brief: offer to plan the whole job, first.
    return words(q) >= 3 ? [{ kind: 'plan' as const }, ...ranked] : ranked;
  }, [query]);

  useEffect(() => setActive(0), [query]);

  const close = () => setOpen(false);
  const choose = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === 'plan') {
      setPlanned(query.trim());
      void run(query.trim());
    } else {
      close();
      router.push(`/plates/${item.slug}`);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      const nodes = Array.from(
        (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('input, button, a[href], [tabindex]:not([tabindex="-1"])'),
      );
      if (nodes.length) {
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (planned) {
        setPlanned(null);
        reset();
      } else close();
    } else if (!planned && e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (!planned && e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (planned) {
        if (query.trim() !== planned) {
          setPlanned(query.trim());
          void run(query.trim());
        }
      } else choose(items[active]);
    }
  };

  const ui = (
    <AnimatePresence>
      {open && (
        <motion.div
          className="palette-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => e.target === e.currentTarget && close()}
        >
          <motion.div
            className="palette"
            role="dialog"
            aria-modal="true"
            aria-label="Find a tool or plan a job"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.22, ease: EASE }}
            onKeyDown={onKeyDown}
          >
            <div className="palette-input">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="m15.5 15.5 5 5" stroke="currentColor" strokeWidth="2" />
              </svg>
              <input
                ref={input}
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="What do you need to do? Try “cut out product shots and add alt text”"
                role="combobox"
                aria-expanded={!planned}
                aria-controls={listId}
                aria-activedescendant={!planned && items[active] ? `${listId}-${active}` : undefined}
                aria-autocomplete="list"
                spellCheck={false}
              />
              <kbd>Esc</kbd>
            </div>

            {planned ? (
              <div className="palette-body">
                <button type="button" className="link-btn small palette-back" onClick={() => { setPlanned(null); reset(); }}>
                  Back to tools
                </button>
                {error && <p className="bad small">{error}</p>}
                {plan && <PlanView brief={planned} plan={plan} refining={refining} onNavigate={close} />}
              </div>
            ) : (
              <ul className="palette-list" id={listId} role="listbox" aria-label="Results">
                {items.length === 0 && <li className="palette-empty">No tool matches that. Describe the whole job in a few words to get a plan.</li>}
                {items.map((it, i) => {
                  if (it.kind === 'plan') {
                    return (
                      <li
                        key="plan"
                        id={`${listId}-${i}`}
                        role="option"
                        aria-selected={active === i}
                        className="palette-item palette-plan"
                        onMouseEnter={() => setActive(i)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          choose(it);
                        }}
                      >
                        <span className="palette-icon" aria-hidden="true">
                          <svg width="16" height="16" viewBox="0 0 24 24">
                            <path d="M5 6h14M5 12h10M5 18h6" stroke="currentColor" strokeWidth="2" fill="none" />
                          </svg>
                        </span>
                        <span className="palette-text">
                          <b>Plan this job</b>
                          <span>
                            {mode === 'model'
                              ? 'An open model on VisQuery’s server reads the text of your brief and orders the tools. Pictures are never sent.'
                              : 'Matches your brief to the tools and puts them in order.'}
                          </span>
                        </span>
                        <kbd>Enter</kbd>
                      </li>
                    );
                  }
                  const p = PLATES.find((x) => x.slug === it.slug)!;
                  return (
                    <li
                      key={p.slug}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={active === i}
                      className="palette-item"
                      data-verb={p.verb}
                      onMouseEnter={() => setActive(i)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        choose(it);
                      }}
                    >
                      <span className="palette-icon palette-verb" aria-hidden="true" />
                      <span className="palette-text">
                        <b>{p.task}</b>
                        <span>
                          {getVerb(p.verb).title}, plate {p.no}: {p.title}
                        </span>
                      </span>
                      <span className="palette-weight">{p.weight === 'no download' ? 'No download' : p.weight}</span>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="palette-foot">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> to move, <kbd>Enter</kbd> to open
              </span>
              <span>Tools run on your device; Studio uploads only if you allow it.</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return mounted ? createPortal(ui, document.body) : null;
}
