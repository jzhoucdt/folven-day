import { useI18n } from '../i18n';
import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Priority } from '../types';
import { PRIORITY_CONFIG } from './taskPresentation';

interface TaskCheckboxProps {
  checked: boolean;
  priority: Priority;
  onChange: (e: React.MouseEvent) => void;
  size?: 'sm' | 'md';
  label?: string;
  abandoned?: boolean;
}

export const TaskCheckbox: React.FC<TaskCheckboxProps> = ({
  checked,
  priority,
  onChange,
  size = 'md',
  label,
  abandoned = false,
}) => {
  const { t } = useI18n();
  const priorityConfig = PRIORITY_CONFIG[priority];
  const color = priorityConfig.color;
  const dim = size === 'sm' ? 'w-[calc(18*var(--u))] h-[calc(18*var(--u))]' : 'w-5 h-5';
  const indicatorDim = size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3';
  const reduced = useReducedMotion();
  const baseLabel = label ?? t('tasks.completeTask');
  const ariaLabel = `${baseLabel} · ${priorityConfig.label}`;

  return (
    <motion.button
      type="button"
      onClick={onChange}
      aria-label={ariaLabel}
      aria-pressed={checked}
      whileTap={reduced ? undefined : 'pressed'}
      animate={checked && !reduced ? 'checked' : 'idle'}
      className={`fv-target-24 group relative flex items-center justify-center rounded-full shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--surface)] ${dim}`}
    >
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full transition-colors duration-150"
        variants={{ idle: { scale: 1 }, checked: { scale: [0.82, 1.12, 1] }, pressed: { scale: 0.88 } }}
        transition={{ duration: reduced ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
        style={{
          borderWidth: '1.75px',
          borderStyle: 'solid',
          borderColor: abandoned ? 'var(--priority-none)' : checked ? '#2DBE60' : color,
          backgroundColor: checked ? '#2DBE60' : 'transparent',
        }}
      >
        {abandoned ? (
          <svg
            viewBox="0 0 14 14"
            className="w-2.5 h-2.5 text-[color:var(--text-muted)]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5" />
          </svg>
        ) : checked ? (
          <svg
            viewBox="0 0 14 14"
            className="w-3 h-3 text-white"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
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
        ) : priority === 'high' ? (
          <svg
            viewBox="0 0 14 14"
            className={indicatorDim}
            fill="none"
            aria-hidden="true"
            data-priority-indicator="high"
          >
            <path d="M7 2.8V8.1" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
            <circle cx="7" cy="10.9" r="1.15" fill={color} />
          </svg>
        ) : priority === 'medium' ? (
          <svg
            viewBox="0 0 14 14"
            className={indicatorDim}
            fill="none"
            aria-hidden="true"
            data-priority-indicator="medium"
          >
            <path d="M3.8 5.2H10.2M3.8 8.8H10.2" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        ) : priority === 'low' ? (
          <svg
            viewBox="0 0 14 14"
            className={indicatorDim}
            fill="none"
            aria-hidden="true"
            data-priority-indicator="low"
          >
            <circle cx="7" cy="7" r="2" fill={color} />
          </svg>
        ) : (
          <span
            className="w-2 h-2 rounded-full opacity-0 group-hover:opacity-25 transition-opacity"
            style={{ backgroundColor: color }}
          />
        )}
      </motion.span>
    </motion.button>
  );
};
