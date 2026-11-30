'use client';

// "Start here": three short routes through the tools, one per kind of visitor.

import Link from 'next/link';
import { motion } from 'motion/react';
import RevealText from '@/components/motion/RevealText';
import { getPlate } from '@/lib/plates';

const EASE = [0.22, 1, 0.36, 1] as const;

const PATHS = [
  {
    who: 'You design or photograph',
    why: 'Clean cut-outs, depth for compositing, and alt text you can trust before it goes live.',
    steps: ['background-removal', 'photo-to-3d', 'caption-trust'],
  },
  {
    who: 'You work on buildings',
    why: 'Pick out a facade element and find others like it, then turn site photos and captures into 3D.',
    steps: ['segment-and-search', 'photo-to-3d', 'splat-gallery'],
  },
  {
    who: 'You study or build AI',
    why: 'Watch embeddings, diffusion and retrieval work step by step, each with a small evaluation you can rerun.',
    steps: ['embedding-space', 'denoising-theater', 'research-radar'],
  },
];

export default function Paths() {
  return (
    <section id="start" className="paths" aria-labelledby="start-title">
      <header className="tools-head">
        <RevealText as="h2" id="start-title" text="Not sure where to begin?" inView />
        <p>Three short routes, each three tools long. Every tool keeps your picture, so you can follow one photo through.</p>
      </header>
      <div className="path-grid">
        {PATHS.map((path, i) => (
          <motion.article
            key={path.who}
            className="path"
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.7, delay: i * 0.08, ease: EASE }}
          >
            <h3>{path.who}</h3>
            <p>{path.why}</p>
            <ol>
              {path.steps.map((slug) => {
                const p = getPlate(slug);
                return (
                  <li key={slug} data-verb={p.verb}>
                    <Link href={`/plates/${slug}`}>
                      <i aria-hidden="true" />
                      {p.task}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </motion.article>
        ))}
      </div>
    </section>
  );
}
