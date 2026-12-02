'use client';

// The tool grid, led by tasks ("Remove a background") rather than model names. A filter by
// verb re-flows the grid with layout animation; once a visitor has brought a picture, every
// tile is drawn from it instead of the sample photo. Each tile is an artboard: hovering selects
// it (corner handles, its size) and slides the wipe to show more of the pass.

import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useState } from 'react';
import PassArt from '@/components/PassArt';
import { getPass } from '@/lib/passes';
import { PLATES } from '@/lib/plates';
import { clearPicture, usePicture } from '@/lib/picture';
import { VERBS, getVerb, type Verb } from '@/lib/verbs';

const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: 'spring', stiffness: 420, damping: 38, mass: 0.8 } as const;

export default function Tools() {
  const [filter, setFilter] = useState<'all' | Verb>('all');
  const picture = usePicture();
  const shown = PLATES.filter((p) => filter === 'all' || p.verb === filter);
  const filters: { id: 'all' | Verb; label: string; count: number }[] = [
    { id: 'all', label: 'All tools', count: PLATES.length },
    ...VERBS.map((v) => ({ id: v.id, label: v.title, count: PLATES.filter((p) => p.verb === v.id).length })),
  ];

  return (
    <section id="tools" className="tools" aria-labelledby="tools-title">
      <header className="tools-head">
        <h2 id="tools-title">Pick what you want to do</h2>
        <p>
          Each tool runs a real model on your device, then lets you look inside it, read where it came from, and test
          how far to trust it on your own pictures.
        </p>
      </header>

      <div className="tools-bar">
        <LayoutGroup id="tool-filter">
          <div className="filters" role="tablist" aria-label="Filter tools">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                className="filter"
                data-verb={f.id === 'all' ? undefined : f.id}
                onClick={() => setFilter(f.id)}
              >
                {filter === f.id && <motion.span className="filter-pill" layoutId="filter-pill" transition={SPRING} />}
                <span className="filter-label">
                  {f.id !== 'all' && <i aria-hidden="true" />}
                  {f.label}
                  <span className="filter-count">{f.count}</span>
                </span>
              </button>
            ))}
          </div>
        </LayoutGroup>
        <AnimatePresence>
          {picture && (
            <motion.p
              className="tools-picture"
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 12 }}
              transition={{ duration: 0.35, ease: EASE }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={picture.url} alt="" />
              <span>Every tool will open with your picture.</span>
              <button type="button" className="link-btn" onClick={() => void clearPicture()}>
                Forget it
              </button>
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <motion.ul className="tool-grid" layout transition={SPRING}>
        <AnimatePresence mode="popLayout" initial={false}>
          {shown.map((p, i) => (
            <motion.li
              key={p.slug}
              layout
              data-verb={p.verb}
              className={`tool ${i === 0 && filter === 'all' ? 'tool-wide' : ''}`}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={SPRING}
            >
              <Link href={`/plates/${p.slug}`} className="tool-link">
                {/* The frame name above the artboard, as a design tool labels a frame on its canvas. */}
                <span className="tool-frame">
                  <span>
                    Plate {p.no}: {p.title}
                  </span>
                  <span className="tool-weight">{p.weight === 'no download' ? 'No download' : p.weight}</span>
                </span>
                <div className="tool-card">
                  <div className="tool-art">
                    <PassArt
                      src={picture?.url ?? `/samples/${p.art.sample}`}
                      focus={picture ? [0.5, 0.45] : p.art.focus}
                      pass={p.art.pass}
                      alt=""
                    />
                    <span className="tool-pass" aria-hidden="true">
                      Photo | {getPass(p.art.pass).title}
                    </span>
                    <span className="tool-verb">
                      <i aria-hidden="true" />
                      {getVerb(p.verb).title}
                    </span>
                  </div>
                  <div className="tool-text">
                    <h3>{p.task}</h3>
                    <p className="tool-summary">{p.summary}</p>
                  </div>
                  <span className="handles" aria-hidden="true" />
                </div>
              </Link>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
    </section>
  );
}
