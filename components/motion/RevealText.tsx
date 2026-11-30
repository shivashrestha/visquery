'use client';

// Words rise out of a mask one after another, like type set line by line. Runs once, either
// on mount or when the text first scrolls into view.

import { motion, useReducedMotion } from 'motion/react';
import { Fragment, type JSX } from 'react';

const EASE = [0.22, 1, 0.36, 1] as const;

interface Props {
  text: string;
  as?: keyof JSX.IntrinsicElements;
  className?: string;
  id?: string;
  delay?: number;
  stagger?: number;
  /** Animate when scrolled into view instead of on mount. */
  inView?: boolean;
}

export default function RevealText({ text, as = 'span', className, id, delay = 0, stagger = 0.055, inView = false }: Props) {
  const reduce = useReducedMotion();
  const Tag = motion[as as 'span'];
  const words = text.split(' ');
  const trigger = inView
    ? { initial: 'hidden', whileInView: 'shown', viewport: { once: true, amount: 0.6 } }
    : { initial: 'hidden', animate: 'shown' };
  return (
    <Tag className={className} id={id} aria-label={text} {...(reduce ? {} : trigger)} transition={{ staggerChildren: stagger, delayChildren: delay }}>
      {words.map((w, i) => (
        <Fragment key={i}>
          <span className="reveal-word" aria-hidden="true">
            <motion.span
              className="reveal-inner"
              variants={{ hidden: { y: '105%' }, shown: { y: '0%' } }}
              transition={{ duration: 0.85, ease: EASE }}
            >
              {w}
            </motion.span>
          </span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </Tag>
  );
}
