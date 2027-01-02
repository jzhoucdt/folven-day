import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { applyInertFallback } from '../lib/domCompat';

export function TaskCollapsiblePanel({ id, open, reducedMotion, className = '', children }: {
  id: string;
  open: boolean;
  reducedMotion: boolean;
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (panel.current && !open) return applyInertFallback(panel.current, true);
  });

  return (
    <motion.div
      ref={panel}
      id={id}
      inert={!open}
      aria-hidden={!open}
      initial={false}
      animate={{ height: open ? 'auto' : 0, opacity: open ? 1 : 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
      className={`overflow-hidden ${open ? '' : 'pointer-events-none'} ${className}`}
    >
      {children}
    </motion.div>
  );
}
