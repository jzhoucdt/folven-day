import { useEffect, useRef, useState } from 'react';
import { createCompletionUndo, undoRemainingMs } from '../../features/calendar/completionToggle';
import { haptics } from '../../lib/haptics';
import { describeError } from '../../runtime';
import type { CompletionUndoState } from './calendarTypes';

interface UseCalendarCompletionOptions {
  onToggleTask?: (id: string, completed: boolean) => void | Promise<void>;
  onError: (message: string) => void;
}

export function useCalendarCompletion({ onToggleTask, onError }: UseCalendarCompletionOptions) {
  const [completionUndo, setCompletionUndo] = useState<CompletionUndoState | null>(null);
  const pendingCompletion = useRef(new Set<string>());

  useEffect(() => {
    if (!completionUndo) return;
    const timer = window.setTimeout(() => setCompletionUndo(null), undoRemainingMs(completionUndo, Date.now()));
    return () => window.clearTimeout(timer);
  }, [completionUndo]);

  const toggleCardTask = async (id: string, completed: boolean) => {
    if (!onToggleTask || pendingCompletion.current.has(id)) return;
    pendingCompletion.current.add(id);
    onError('');
    try {
      await onToggleTask(id, completed);
      if (completed) {
        haptics.fire('success');
        setCompletionUndo({ ...createCompletionUndo(Date.now()), undo: async () => { await onToggleTask(id, false); } });
      } else {
        haptics.fire('cancel');
        setCompletionUndo(null);
      }
    } catch (error) {
      onError(describeError(error));
    } finally {
      pendingCompletion.current.delete(id);
    }
  };

  const undoCompletion = async () => {
    const current = completionUndo;
    if (!current) return;
    setCompletionUndo(null);
    try {
      await current.undo();
      haptics.fire('cancel');
    } catch (error) {
      onError(describeError(error));
    }
  };

  return { completionUndo, toggleCardTask, undoCompletion };
}
