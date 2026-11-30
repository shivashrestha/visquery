'use client';

import { MotionConfig } from 'motion/react';

/** Motion follows the visitor's "reduce motion" setting everywhere. */
export default function Providers({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
