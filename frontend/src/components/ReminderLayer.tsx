import { AnimatePresence } from 'motion/react';
import { useEffect, useSyncExternalStore } from 'react';
import { toDateKey } from '../features/habits/habitSchedule';
import {
  clearReminderCardsForEntity, clearReminderCardsForTask, dismissReminderCard, getReminderCards, snoozeReminderCard, subscribeReminderCards,
} from '../native/reminderBus';
import { taskReminderTiming } from '../native/reminderTiming';
import { upsertEntity, useEntities, useEntitySnapshot } from '../runtime';
import { habitCheckin } from '../utils/viewData';
import { ReminderToastCard } from './ReminderToastCard';

/** Renders the oldest pending reminder as the floating reminder card; the rest queue behind it. */
export function ReminderLayer({ onFocus, onOpenHabit }: { onFocus: (taskId: string) => void; onOpenHabit?: (habitId: string) => void }) {
  const cards = useSyncExternalStore(subscribeReminderCards, getReminderCards, getReminderCards);
  const tasks = useEntities('task');
  const { entities: habits, loaded: habitsLoaded } = useEntitySnapshot('habit');
  const checkins = useEntities('habitCheckin');
  const card = cards[0];
  const isHabit = card?.entityType === 'habit';
  const entityId = card ? (card.entityId ?? card.taskId) : undefined;
  const task = card && !isHabit ? tasks.find((item) => item.id === entityId) : undefined;
  const timing = card?.timing ?? (task ? taskReminderTiming(task) ?? undefined : undefined);

  useEffect(() => {
    const today = toDateKey(new Date());
    for (const item of cards) {
      const targetId = item.entityId ?? item.taskId;
      if (item.entityType === 'habit') {
        const live = habits.find((entry) => entry.id === targetId);
        const existing = checkins.find((entry) => entry.habitId === targetId && entry.checkinDate === today);
        const target = Math.max(1, live?.targetCount ?? 1);
        const completedToday = (existing?.count ?? 0) >= target;
        if (habitsLoaded && (!live || Boolean(live.archivedAt) || !live.reminderTime || completedToday)) {
          clearReminderCardsForEntity('habit', targetId);
        }
        continue;
      }
      const live = tasks.find((entry) => entry.id === targetId);
      if (tasks.length && (!live || live.status !== 'todo')) clearReminderCardsForTask(targetId);
    }
  }, [cards, tasks, habits, habitsLoaded, checkins]);

  const complete = () => {
    if (!card) return;
    const targetId = card.entityId ?? card.taskId;
    if (card.entityType === 'habit') {
      clearReminderCardsForEntity('habit', targetId);
      const habit = habits.find((entry) => entry.id === targetId);
      if (!habit || habit.archivedAt) return;
      const today = toDateKey(new Date());
      const existing = checkins.find((entry) => entry.habitId === targetId && entry.checkinDate === today);
      const target = Math.max(1, habit.targetCount);
      const current = existing?.count ?? 0;
      if (current >= target) return;
      void habitCheckin(habit, today, existing)
        .then((row) => upsertEntity('habitCheckin', row.id, { ...row, count: current + 1 }))
        .catch((error: unknown) => console.error('DailyOS habit reminder check-in failed', error));
      return;
    }
    clearReminderCardsForTask(targetId);
    void upsertEntity('task', targetId, { status: 'completed', completedAt: new Date().toISOString() })
      .catch((error: unknown) => console.error('DailyOS reminder complete failed', error));
  };

  return <AnimatePresence>
    {card && <ReminderToastCard key={card.key} card={{ ...card, timing }} queued={cards.length - 1}
      info={{ repeats: isHabit ? true : Boolean(task?.rrule) }}
      onFocus={() => {
        const targetId = card.entityId ?? card.taskId;
        if (card.entityType === 'habit') {
          clearReminderCardsForEntity('habit', targetId);
          onOpenHabit?.(targetId);
          return;
        }
        clearReminderCardsForTask(targetId);
        onFocus(targetId);
      }}
      onComplete={complete}
      onSnooze={(minutes) => snoozeReminderCard(card, minutes)}
      onClose={() => dismissReminderCard(card.key)} />}
  </AnimatePresence>;
}
