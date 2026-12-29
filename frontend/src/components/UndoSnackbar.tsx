import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useI18n } from '../i18n';

export const UNDO_SNACKBAR_DURATION_MS = 5000;

export interface UndoSnackbarNotice {
  id: string;
  label: string;
  duration?: number;
  undo: () => Promise<void>;
}

interface UndoSnackbarProps {
  notice: UndoSnackbarNotice | null;
  onDismiss: () => void;
  onError?: (error: unknown) => void;
}

/**
 * App-level floating 5-second undo snackbar for reversible deletions.
 * Pauses auto-dismissal and countdown progress on hover or keyboard focus.
 */
export function UndoSnackbar({ notice, onDismiss, onError }: UndoSnackbarProps) {
  return (
    <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[65] pointer-events-none">
      <AnimatePresence>
        {notice && (
          <UndoSnackbarPill
            key={notice.id}
            notice={notice}
            onDismiss={onDismiss}
            onError={onError}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function UndoSnackbarPill({
  notice,
  onDismiss,
  onError,
}: {
  notice: UndoSnackbarNotice;
  onDismiss: () => void;
  onError?: (error: unknown) => void;
}) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const duration = notice.duration ?? UNDO_SNACKBAR_DURATION_MS;
  const [remainingMs, setRemainingMs] = useState(duration);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const startedAtRef = useRef<number | null>(null);
  const remainingRef = useRef(duration);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const paused = hovered || focused || busy;

  useEffect(() => {
    if (paused) {
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        const nextRemaining = Math.max(0, remainingRef.current - elapsed);
        remainingRef.current = nextRemaining;
        startedAtRef.current = null;
        setRemainingMs(nextRemaining);
      }
      return;
    }

    const waitMs = remainingRef.current;
    if (waitMs <= 0) {
      onDismissRef.current();
      return;
    }

    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      startedAtRef.current = null;
      remainingRef.current = 0;
      setRemainingMs(0);
      onDismissRef.current();
    }, waitMs);

    return () => {
      window.clearTimeout(timer);
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        const nextRemaining = Math.max(0, remainingRef.current - elapsed);
        remainingRef.current = nextRemaining;
        startedAtRef.current = null;
      }
    };
  }, [paused]);

  const handleUndo = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await notice.undo();
      onDismissRef.current();
    } catch (error) {
      setBusy(false);
      onError?.(error);
    }
  };

  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, remainingMs / duration)) : 0;

  return (
    <motion.div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
      className="relative pointer-events-auto overflow-hidden rounded-full px-4 py-2.5 flex items-center bg-[color:var(--text-primary)] text-[color:var(--canvas)] shadow-[var(--card-shadow)] text-xs"
      initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
    >
      <span className="font-medium tracking-tight">{notice.label}</span>
      <span aria-hidden="true" className="opacity-50 mx-2.5">•</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleUndo()}
        aria-label={t('tasks.undoNotice', { label: notice.label })}
        className="font-medium underline underline-offset-2 hover:opacity-80 disabled:opacity-50 fv-focus-ring rounded-sm"
      >
        {t('tasks.undo')}
      </button>
      <motion.span
        key={`${notice.id}-${paused ? 'paused' : 'running'}-${remainingMs}`}
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-[2px] origin-left bg-[color:var(--canvas)] opacity-70"
        initial={{ scaleX: progressRatio }}
        animate={{ scaleX: paused ? progressRatio : 0 }}
        transition={paused ? { duration: 0 } : { duration: remainingMs / 1000, ease: 'linear' }}
      />
    </motion.div>
  );
}
