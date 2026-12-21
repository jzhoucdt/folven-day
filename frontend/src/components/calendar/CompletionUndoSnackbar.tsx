import { motion, useReducedMotion } from 'motion/react';
import { undoRemainingMs } from '../../features/calendar/completionToggle';
import { useI18n } from '../../i18n';
import type { CompletionUndoState } from './calendarTypes';

/** 完成后的 3 秒撤销条（与 TasksView 的 TaskUndoSnackbar 同款写法，本地复制以免改动列表页）。 */
export function CompletionUndoSnackbar({ notice, onUndo }: { notice: CompletionUndoState; onUndo: () => void }) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const remaining = undoRemainingMs(notice, Date.now());
  return (
    <motion.div
      role="status"
      className="relative pointer-events-auto overflow-hidden rounded-xl px-4 py-2.5 flex items-center gap-2 bg-[color:var(--text-primary)] text-[color:var(--canvas)] shadow-[var(--card-shadow)] text-xs"
      initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
    >
      <span>{t('tasks.completed')}</span>
      <span aria-hidden="true">·</span>
      <button type="button" onClick={onUndo} aria-label={t('calendar.undoCompletion')} className="font-medium underline underline-offset-2 focus-visible:outline-[color:var(--canvas)]">
        {t('tasks.undo')}
      </button>
      <motion.span
        key={notice.expiresAt}
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[color:var(--canvas)] opacity-40"
        initial={{ scaleX: notice.duration ? remaining / notice.duration : 0 }}
        animate={{ scaleX: 0 }}
        transition={{ duration: remaining / 1000, ease: 'linear' }}
      />
    </motion.div>
  );
}
