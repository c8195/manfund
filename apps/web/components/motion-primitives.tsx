'use client';

import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { usePathname } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';

/**
 * Apple-inspired spring physics: crisp, weighted, zero bouncy wobble.
 * Automatically respects OS-level prefers-reduced-motion via MotionConfig and useReducedMotion.
 */
export const APPLE_SPRING = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 32,
  mass: 0.85,
};

export const APPLE_SNAPPY = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.7,
};

export function MotionRoot({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const prefersReduced = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={pathname}
        initial={prefersReduced ? { opacity: 1, y: 0 } : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={prefersReduced ? { opacity: 1, y: 0 } : { opacity: 0, y: -6 }}
        transition={prefersReduced ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

export function Reveal({
  children,
  delay = 0,
  className = '',
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={prefersReduced ? { opacity: 1, y: 0 } : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReduced ? { duration: 0 } : { ...APPLE_SPRING, delay }}
    >
      {children}
    </motion.div>
  );
}

export function InteractiveCard({
  children,
  className = '',
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      style={style}
      whileHover={prefersReduced ? undefined : { y: -2 }}
      whileTap={prefersReduced ? undefined : { scale: 0.99 }}
      transition={prefersReduced ? { duration: 0 } : APPLE_SNAPPY}
    >
      {children}
    </motion.div>
  );
}

export function ActivePill({ layoutId }: { layoutId: string }) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.span
      layoutId={layoutId}
      className="mf-nav-pill-bg"
      aria-hidden="true"
      transition={prefersReduced ? { duration: 0 } : APPLE_SNAPPY}
    />
  );
}
