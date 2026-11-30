'use client';

// The home page opens as one scroll story. A photo, drawn as a live CMYK halftone, stays pinned
// while four short steps scroll past: the introduction, then Read, Create and Explore. Each step
// re-forms the same dots. Visitors can drop in their own photo at any point; it then becomes
// "your picture" in every tool.

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AnimatePresence, motion, useScroll, useSpring, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import RevealText from '@/components/motion/RevealText';
import { platesFor } from '@/lib/plates';
import { setPicture, usePicture } from '@/lib/picture';
import { SAMPLES } from '@/lib/samples';
import { getVerb, type Verb } from '@/lib/verbs';

const Field = dynamic(() => import('@/components/hero/Field'), { ssr: false });

const EASE = [0.22, 1, 0.36, 1] as const;
const START = Math.max(0, SAMPLES.findIndex((s) => s.file.startsWith('mudejar')));

const STEPS: { id: 'intro' | Verb; verb: Verb; title: string; body: string }[] = [
  { id: 'intro', verb: 'read', title: '', body: '' },
  {
    id: 'read',
    verb: 'read',
    title: 'Ask what is in it.',
    body: 'Vision models turn a picture into numbers. With them you can select any object with one click, sort photos by what they show, and check whether an AI caption is telling the truth.',
  },
  {
    id: 'create',
    verb: 'create',
    title: 'Make something new from it.',
    body: 'Lift a subject off its background with a clean, soft edge, and watch a diffusion model, trained in your browser, pull an image out of pure noise.',
  },
  {
    id: 'explore',
    verb: 'explore',
    title: 'Step inside it.',
    body: 'Guess how deep a photo is and orbit it in 3D, walk around real Gaussian-splat captures, and wander a map of this week’s vision research.',
  },
];

function useMedia(query: string) {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    setMatch(m.matches);
    const on = () => setMatch(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return match;
}

export default function Story() {
  const [active, setActive] = useState(0);
  const [sample, setSample] = useState(START);
  const [useMine, setUseMine] = useState(true);
  const [failed, setFailed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const picture = usePicture();
  const dark = useMedia('(prefers-color-scheme: dark)');
  const still = useMedia('(prefers-reduced-motion: reduce)');
  const reduce = useReducedMotion();
  const section = useRef<HTMLElement>(null);
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  // Which step sits on the middle line of the viewport.
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
        }
      },
      { rootMargin: '-48% 0px -48% 0px' },
    );
    stepRefs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  // A new picture always takes the stage.
  useEffect(() => {
    if (picture) setUseMine(true);
  }, [picture]);

  const { scrollYProgress } = useScroll({ target: section, offset: ['start start', 'end end'] });
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 24, mass: 0.3 });

  const verb = STEPS[active].verb;
  const info = getVerb(verb);
  const showingMine = !!picture && useMine;
  const s = SAMPLES[sample];
  const src = showingMine ? picture!.url : `/hero/${s.file.replace(/\.jpg$/, '')}.bin`;
  const name = showingMine ? 'Your picture' : s.name;

  const choose = (files: FileList | null) => {
    const f = files && Array.from(files).find((x) => x.type.startsWith('image/'));
    if (f) void setPicture(f);
  };

  const jump = (i: number) => {
    const el = stepRefs.current[i];
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.5 + el.offsetHeight * 0.5;
    window.scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <section className="story" ref={section} data-verb={verb} aria-label="Introduction">
      <div
        className={`story-media ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          choose(e.dataTransfer.files);
        }}
      >
        <div className="story-stage">
          {failed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="hero-fallback" src={showingMine ? picture!.url : `/samples/${s.file}`} alt={name} />
          ) : (
            <Field key={src} src={src} verb={verb} dark={dark} reducedMotion={still} onReady={(ok) => !ok && setFailed(true)} />
          )}

          <nav className="story-rail" aria-label="Story steps">
            {STEPS.map((st, i) => (
              <button
                key={st.id}
                type="button"
                className="rail-dot"
                data-verb={st.verb}
                aria-current={active === i ? 'step' : undefined}
                aria-label={i === 0 ? 'Introduction' : getVerb(st.verb).title}
                onClick={() => jump(i)}
              >
                {active === i && <motion.i layoutId="rail-active" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />}
                <span>{i === 0 ? 'Start' : getVerb(st.verb).title}</span>
              </button>
            ))}
          </nav>

          <AnimatePresence>
            {dragging && (
              <motion.div className="drop-veil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                Drop to print your photo
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="story-caption">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={`${verb}-${name}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.25, ease: EASE }}
            >
              <b>{name}</b>, {dark ? info.captionDark : info.caption}
            </motion.p>
          </AnimatePresence>
          <div className="story-caption-actions">
            {picture && (
              <button type="button" className="link-btn" onClick={() => setUseMine((v) => !v)}>
                {showingMine ? 'Show a sample' : 'Show my picture'}
              </button>
            )}
            {!showingMine && (
              <button type="button" className="link-btn" onClick={() => setSample((p) => (p + 1) % SAMPLES.length)}>
                Next sample
              </button>
            )}
          </div>
        </div>
        <motion.div className="story-progress" style={{ scaleX: progress }} aria-hidden="true" />
      </div>

      <div className="story-steps">
        {STEPS.map((st, i) => (
          <div
            key={st.id}
            ref={(el) => {
              stepRefs.current[i] = el;
            }}
            data-step={i}
            data-verb={st.verb}
            className={`story-step ${i === 0 ? 'story-intro' : ''}`}
          >
            {i === 0 ? (
              <div className="intro">
                <RevealText as="h1" className="intro-title" text="AI tools for your pictures, running on your own device." stagger={0.06} />
                <motion.div
                  className="intro-body"
                  initial={reduce ? false : { opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.8, delay: 0.55, ease: EASE }}
                >
                  <p className="intro-lede">
                    Remove backgrounds, turn photos into 3D, select objects and check AI captions. Made for designers,
                    architects, photographers and students.
                  </p>
                  <p className="intro-note">
                    Free, with no sign-up. Every model runs in your browser, so your pictures are never uploaded.
                  </p>
                  <div className="intro-actions">
                    <button type="button" className="btn btn-lg" onClick={() => fileInput.current?.click()}>
                      {picture ? 'Use a different photo' : 'Try it with your photo'}
                    </button>
                    <a className="btn ghost btn-lg" href="#tools">
                      Browse the tools
                    </a>
                    <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => choose(e.target.files)} />
                  </div>
                  <p className="scroll-hint" aria-hidden="true">
                    <i />
                    Scroll to see how a machine reads a picture
                  </p>
                </motion.div>
              </div>
            ) : (
              <motion.div
                className="step"
                animate={{ opacity: active === i ? 1 : 0.28 }}
                transition={{ duration: 0.4, ease: EASE }}
              >
                <p className="step-verb">
                  <i aria-hidden="true" />
                  {getVerb(st.verb).title}
                </p>
                <RevealText as="h2" className="step-title" text={st.title} inView />
                <p className="step-body">{st.body}</p>
                <ul className="step-tools">
                  {platesFor(st.verb).map((p) => (
                    <li key={p.slug}>
                      <Link href={`/plates/${p.slug}`}>{p.task}</Link>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

