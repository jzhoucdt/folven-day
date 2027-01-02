import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { applyInertFallback } from '../lib/domCompat';
import { useReducedMotion } from '../lib/useReducedMotion';

function TransitionPane({ className, children }: { className?: string; children: ReactNode }) {
  const present = useIsPresent();
  const pane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (pane.current && !present) return applyInertFallback(pane.current, true);
  }, [present]);

  return (
    <motion.div ref={pane} inert={!present} aria-hidden={!present}
      className={present ? className : `${className ?? ''} pointer-events-none`}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}>
      {children}
    </motion.div>
  );
}

export function ViewTransition({ viewKey, className, children }: { viewKey: string | null; className?: string; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  if (reducedMotion) return viewKey === null ? null : <div key={viewKey} className={className}>{children}</div>;

  return (
    <AnimatePresence mode="wait" initial={false}>
      {viewKey !== null && <TransitionPane key={viewKey} className={className}>{children}</TransitionPane>}
    </AnimatePresence>
  );
}
