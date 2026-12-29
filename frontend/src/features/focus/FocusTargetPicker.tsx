import { useI18n } from '../../i18n';
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import type { Habit, Task } from '../../types';
import { TaskPinIndicator } from '../../components/TaskPin';
import { compareTaskPins } from '../tasks/taskPinning';

export type FocusTarget = { kind: 'task' | 'habit'; id: string } | null;

interface Props {
  tasks: Task[];
  habits: Habit[];
  target: FocusTarget;
  onPick: (target: FocusTarget) => void;
  onClose: () => void;
  onCreateTask?: (title: string) => Promise<string>;
  onCreateHabit?: (name: string) => Promise<string>;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  className?: string;
}

/** Searchable popover for linking a focus session to a task or habit. */
export function FocusTargetPicker({ tasks, habits, target, onPick, onClose, onCreateTask, onCreateHabit, triggerRef, className = '' }: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'task' | 'habit'>(target?.kind ?? 'task');
  const [query, setQuery] = useState('');
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const down = (event: MouseEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target) && !triggerRef?.current?.contains(event.target)) onClose();
    };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [onClose, triggerRef]);

  const closeFromPicker = () => {
    onClose();
    triggerRef?.current?.focus({ preventScroll: true });
  };

  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLowerCase();
  const searchLabel = tab === 'task' ? t('views.focus.searchTasks') : t('views.focus.searchHabits');
  const items: { id: string; label: string; color?: string; isPinned?: boolean }[] = tab === 'task'
    ? tasks.filter((task) => !task.completed && task.title.toLowerCase().includes(needle)).sort(compareTaskPins)
      .map((task) => ({ id: task.id, label: task.title, isPinned: task.isPinned }))
    : habits.filter((habit) => !habit.archived && habit.name.toLowerCase().includes(needle)).map((habit) => ({ id: habit.id, label: habit.name, color: habit.color }));

  const canCreate = tab === 'task' ? Boolean(onCreateTask) : Boolean(onCreateHabit);
  const createAndLink = async (rawName: string) => {
    const clean = rawName.trim();
    if (!clean || creating) return;
    const creator = tab === 'task' ? onCreateTask : onCreateHabit;
    if (!creator) return;
    setCreating(true);
    setCreateError('');
    try {
      const id = await creator(clean);
      onPick({ kind: tab, id });
      closeFromPicker();
    } catch {
      setCreateError(t('views.focus.createFailed'));
    } finally {
      setCreating(false);
    }
  };

  const handleCreateSubmit = (event: FormEvent) => {
    event.preventDefault();
    void createAndLink(draftName);
  };

  const emptyMessage = needle
    ? t('views.focus.noMatches')
    : tab === 'task' ? t('views.focus.noTasksYet') : t('views.focus.noHabitsYet');

  return (
    <div ref={root} role="dialog" aria-label={t('views.focus.linkTarget')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        closeFromPicker();
      }}
      className={`z-30 w-72 rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-2.5 animate-fade-in ${className}`}>
      <div className="inline-flex w-full items-center gap-0.5 p-0.5 rounded-lg bg-[color:var(--surface-subtle)]">
        {(['task', 'habit'] as const).map((item) => (
          <button key={item} type="button" onClick={() => { setTab(item); setCreatingOpen(false); setCreateError(''); }} aria-pressed={tab === item}
            className={`flex-1 py-1 rounded-md text-xs font-medium fv-focus-ring transition-all ${tab === item ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs' : 'text-[color:var(--text-secondary)]'}`}>
            {item === 'task' ? t('views.nav.tasks') : t('views.nav.habits')}
          </button>
        ))}
      </div>
      <label className="mt-2 flex items-center gap-1.5 rounded-lg bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-2.5 py-1.5">
        <Search className="w-3.5 h-3.5 text-[color:var(--text-muted)]" aria-hidden="true" />
        <span className="sr-only">{searchLabel}</span>
        <input autoFocus value={query} onChange={(event) => { setQuery(event.target.value); setCreateError(''); }} placeholder={searchLabel}
          className="flex-1 min-w-0 bg-transparent text-13 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring rounded" />
      </label>
      <div className="mt-1.5 max-h-56 overflow-y-auto">
        <button type="button" onClick={() => { onPick(null); closeFromPicker(); }}
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-13 text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] fv-focus-ring">
          {t('views.focus.unlinkedFocus')}{!target && <Check className="w-3.5 h-3.5 text-[color:var(--accent)]" />}
        </button>
        {items.length === 0 && (
          <div className="pt-2 pb-1">
            <p className="px-2.5 py-2.5 text-center text-xs text-[color:var(--text-muted)]">{emptyMessage}</p>
            {canCreate && (
              trimmedQuery ? (
                <button type="button" disabled={creating} onClick={() => void createAndLink(trimmedQuery)}
                  className="w-full py-2 px-3 rounded-xl border border-[color:var(--border-hairline)] hover:bg-[color:var(--surface-hover)] text-xs font-medium text-[color:var(--text-primary)] flex items-center justify-center gap-1.5 fv-focus-ring disabled:opacity-50 transition-colors">
                  <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{tab === 'task' ? t('views.focus.createNamedTask', { name: trimmedQuery }) : t('views.focus.createNamedHabit', { name: trimmedQuery })}</span>
                </button>
              ) : creatingOpen ? (
                <form onSubmit={handleCreateSubmit} className="flex items-center gap-1.5 pt-1">
                  <input autoFocus type="text" value={draftName} onChange={(event) => { setDraftName(event.target.value); setCreateError(''); }}
                    placeholder={tab === 'task' ? t('views.focus.newTaskPlaceholder') : t('views.focus.newHabitPlaceholder')}
                    aria-label={tab === 'task' ? t('views.focus.newTaskPlaceholder') : t('views.focus.newHabitPlaceholder')}
                    className="flex-1 min-w-0 rounded-lg bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-2.5 py-1.5 text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring" />
                  <button type="submit" disabled={!draftName.trim() || creating}
                    className="shrink-0 rounded-lg bg-[color:var(--accent)] px-2.5 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:opacity-90 disabled:opacity-40 fv-focus-ring transition-opacity">
                    {t('views.common.add')}
                  </button>
                </form>
              ) : (
                <button type="button" onClick={() => { setDraftName(''); setCreatingOpen(true); }}
                  className="w-full py-2 px-3 rounded-xl border border-[color:var(--border-hairline)] hover:bg-[color:var(--surface-hover)] text-xs font-medium text-[color:var(--text-primary)] flex items-center justify-center gap-1.5 fv-focus-ring transition-colors">
                  <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{tab === 'task' ? t('views.focus.createTask') : t('views.focus.createHabit')}</span>
                </button>
              )
            )}
            {createError && <p role="alert" className="mt-1.5 px-2 text-center text-11 text-[color:var(--priority-high)]">{createError}</p>}
          </div>
        )}
        {items.map((item) => {
          const selected = target?.kind === tab && target.id === item.id;
          return (
            <button key={item.id} type="button" onClick={() => { onPick({ kind: tab, id: item.id }); closeFromPicker(); }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-13 text-left text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] fv-focus-ring">
              {item.color && <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />}
              <span className="flex-1 min-w-0 truncate">{item.label}</span>
              {item.isPinned && <TaskPinIndicator className="size-3 text-[color:var(--text-secondary)]" />}
              {selected && <Check className="w-3.5 h-3.5 shrink-0 text-[color:var(--accent)]" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
