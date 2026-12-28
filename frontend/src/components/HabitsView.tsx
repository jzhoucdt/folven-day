import { useI18n } from '../i18n';
import React, { useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Habit } from '../types';
import type { HabitCheckin } from '../types/domain';
import { HalfSheet } from './HalfSheet';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';
import { subscribeMediaQuery } from '../lib/domCompat';
import { HabitFormDialog, type HabitFormInput } from '../features/habits/HabitFormDialog';
import { HabitListPane, type HabitTab } from '../features/habits/HabitListPane';
import { HabitDetailPane } from '../features/habits/HabitDetailPane';

interface HabitsViewProps {
  /** Every habit, active and archived. */
  habits: Habit[];
  days: Date[];
  checkins: HabitCheckin[];
  now: Date;
  onToggleDate: (habitId: string, date: string) => void;
  onSaveHabit: (input: HabitFormInput) => void | Promise<void>;
  onSetArchived: (habitId: string, archived: boolean) => void;
  onDeleteHabit: (habitId: string) => void;
  isMobile?: boolean;
}

const desktopQuery = '(min-width: 1024px)';
const subscribeDesktop = (listener: () => void) => subscribeMediaQuery(window.matchMedia?.(desktopQuery), listener);
const getDesktop = () => window.matchMedia?.(desktopQuery).matches ?? false;

type FormState = { habit?: Habit } | null;

export const HabitsView: React.FC<HabitsViewProps> = ({
  habits, days, checkins, now, onToggleDate, onSaveHabit, onSetArchived, onDeleteHabit, isMobile = false,
}) => {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const docked = useSyncExternalStore(subscribeDesktop, getDesktop, () => false);
  const [tab, setTab] = useState<HabitTab>('active');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<FormState>(null);
  useCloseTopOverlay(!docked && drawerOpen && form === null, () => setDrawerOpen(false));

  const visible = habits.filter((habit) => Boolean(habit.archived) === (tab === 'archived'));
  const showSplit = docked && visible.length > 0;
  const selected = visible.find((habit) => habit.id === selectedId) ?? (showSplit ? visible[0] : undefined);

  const select = (id: string) => { setSelectedId(id); setDrawerOpen(true); };
  const archive = (habit: Habit) => { onSetArchived(habit.id, !habit.archived); setDrawerOpen(false); };
  const remove = (habit: Habit) => { onDeleteHabit(habit.id); setSelectedId(null); setDrawerOpen(false); };
  const edit = (habit: Habit) => { setDrawerOpen(false); setForm({ habit }); };

  const detail = (onClose?: () => void) => selected && (
    <HabitDetailPane key={selected.id} habit={selected} checkins={checkins} now={now} onToggleDate={onToggleDate}
      onToggleArchive={archive} onEdit={edit} onDelete={remove} onClose={onClose} />
  );

  return (
    <div className={`flex-1 flex h-full min-w-0 ${isMobile ? 'pb-20' : ''}`}>
      <div className={`flex-1 min-w-0 overflow-y-auto ${isMobile ? 'px-4 pt-3 pb-6' : 'px-7 py-6'} ${showSplit ? 'max-w-[460px] border-r border-[color:var(--border-hairline)]' : ''}`}>
        <div className={visible.length === 0 ? 'max-w-xl mx-auto w-full' : undefined}>
          <HabitListPane habits={visible} days={days} checkins={checkins} selectedId={selected?.id ?? null} tab={tab}
            onTab={(next) => { setTab(next); setSelectedId(null); }} onSelect={select} onToggleDate={onToggleDate}
            onAdd={() => setForm({})} />
        </div>
      </div>

      {showSplit && (
        <div className="flex-1 min-w-0 overflow-y-auto bg-[#FAFAFA]/60 dark:bg-[#1C1B19]">
          <AnimatePresence mode="wait" initial={false}>
            {selected && (
              <motion.div
                key={selected.id}
                initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: reducedMotion ? 0 : 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                {detail()}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {!docked && (
        <HalfSheet open={drawerOpen && Boolean(selected)} onDismiss={() => setDrawerOpen(false)} title={t('views.habits.details')} initialFocus={false}>
          {detail(() => setDrawerOpen(false))}
        </HalfSheet>
      )}

      <HabitFormDialog open={form !== null} habit={form?.habit} onSubmit={onSaveHabit} onDismiss={() => setForm(null)} />
    </div>
  );
};
