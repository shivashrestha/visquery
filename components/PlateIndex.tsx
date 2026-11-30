'use client';

// The plate's side index. A marker slides to whichever layer is being read.

import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { LAYERS } from '@/lib/layers';

export default function PlateIndex() {
  const [active, setActive] = useState<string>(LAYERS[0].id);
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: '-30% 0px -60% 0px' },
    );
    LAYERS.forEach((l) => {
      const el = document.getElementById(l.id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, []);
  return (
    <nav className="plate-index" aria-label="Plate sections">
      {LAYERS.map((l) => (
        <a key={l.id} href={`#${l.id}`} aria-current={active === l.id ? 'location' : undefined}>
          {active === l.id && (
            <motion.i className="index-marker" layoutId="index-marker" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />
          )}
          <span>{l.roman}</span>
          {l.title}
        </a>
      ))}
    </nav>
  );
}
