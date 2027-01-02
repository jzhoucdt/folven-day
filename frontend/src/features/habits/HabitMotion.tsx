import type React from 'react';
import { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { useReducedMotion } from '../../lib/useReducedMotion';

const CHECK_EASE = [0.16, 1, 0.3, 1] as const;

const CHECK_CIRCLE_VARIANTS = {
  idle: { scale: 1 },
  checked: { scale: [0.82, 1.12, 1] },
  pressed: { scale: 0.88 },
};

interface HabitCheckCircleProps {
  checked: boolean;
  color: string;
  size?: 'sm' | 'md';
}

/**
 * Shared habit check-in visual indicator matching TaskCheckbox's motion vocabulary
 * (press scale 0.88, spring pop [0.82, 1.12, 1], 0.22s SVG checkmark pathLength draw)
 * without rendering an inner <button> so parent interactive buttons stay semantically valid.
 */
export function HabitCheckCircle({ checked, color, size = 'md' }: HabitCheckCircleProps) {
  const reduced = useReducedMotion();
  const dim = size === 'sm' ? 'w-5 h-5' : 'w-6 h-6';
  const iconDim = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  return (
    <motion.span
      aria-hidden="true"
      initial={false}
      variants={CHECK_CIRCLE_VARIANTS}
      transition={{ duration: reduced ? 0 : 0.22, ease: CHECK_EASE }}
      className={`${dim} rounded-full flex items-center justify-center shrink-0 transition-colors duration-150 ${checked ? '' : 'border border-[#DCD8CE] dark:border-[#33353B]'}`}
      style={checked ? { backgroundColor: color } : undefined}
    >
      {checked && (
        <svg
          viewBox="0 0 14 14"
          className={`${iconDim} text-white`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <motion.path
            d="M2.75 7.25L5.75 10.25L11.25 4.25"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0 : 0.22, ease: 'easeOut' }}
          />
        </svg>
      )}
    </motion.span>
  );
}

interface NumericPulseProps {
  value: string | number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Subtle transform/opacity pulse keyed on metric value changes with zero layout shift.
 * Skips the pulse on initial mount and disables motion when reduced motion is preferred.
 */
export function NumericPulse({ value, className, style, children }: NumericPulseProps) {
  const reduced = useReducedMotion();
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
  }, []);

  return (
    <motion.span
      key={String(value)}
      initial={reduced || !mountedRef.current ? false : { scale: 1.08, opacity: 0.72 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: reduced ? 0 : 0.24, ease: CHECK_EASE }}
      className={className}
      style={style}
    >
      {children}
    </motion.span>
  );
}
