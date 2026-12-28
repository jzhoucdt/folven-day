import { useMemo } from 'react';
import { encodeSchedule, type HabitSchedule } from '../features/habits/habitSchedule';
import { nextSortOrder } from '../features/tasks/taskData';
import { t } from '../i18n';
import { useEntities, useUserId } from '../storage/entityHooks';
import { getSyncEngine } from '../storage/syncEngine';
import type { HabitView } from '../types';
import type { SyncEntities, SyncEntityType } from '../types/domain';
import { createHabitViewIndex, dayKey, habitCheckin, habitView, recentDays } from '../utils/viewData';
import { mapRecordsSafely, type SkippedRecord } from './workspaceHelpers';

export interface UseHabitsWorkspaceOptions {
  now: Date;
  dayAnchor: Date;
  locale: string;
}

export function useHabitsWorkspace({ now, dayAnchor, locale }: UseHabitsWorkspaceOptions) {
  const userId = useUserId();
  const sync = getSyncEngine();
  const habitEntities = useEntities('habit');
  const checkins = useEntities('habitCheckin');

  function upsertEntity<T extends SyncEntityType>(entityType: T, entityId: string, patch: Partial<SyncEntities[T]>) {
    return sync.enqueueMutation({ entityType, entityId, op: 'upsert', payload: { ...patch, userId } });
  }
  function deleteEntity<T extends SyncEntityType>(entityType: T, entityId: string) {
    return sync.enqueueMutation({ entityType, entityId, op: 'delete' });
  }

  const allHabitRecords = useMemo(() => [...habitEntities].sort((a, b) => a.sortOrder - b.sortOrder), [habitEntities]);
  const habitRecords = useMemo(() => allHabitRecords.filter((habit) => !habit.archivedAt), [allHabitRecords]);
  const habitDays = useMemo(() => recentDays(dayAnchor, 7), [dayAnchor]);

  const { allHabits, skippedHabitRecords } = useMemo(() => {
    void locale;
    const skipped: SkippedRecord[] = [];
    const index = createHabitViewIndex(checkins, habitDays);
    return {
      allHabits: mapRecordsSafely(allHabitRecords, 'habit', (habit) => habitView(habit, checkins, habitDays, index), skipped),
      skippedHabitRecords: skipped,
    };
  }, [allHabitRecords, checkins, habitDays, locale]);

  const habits = useMemo(() => allHabits.filter((habit) => !habit.archived), [allHabits]);

  async function toggleHabit(id: string, index: number) {
    const habit = habitRecords.find((item) => item.id === id);
    const date = habitDays[index];
    if (!habit || !date) return;
    const key = dayKey(date);
    const existing = checkins.find((item) => item.habitId === id && item.checkinDate === key);
    const view = habits.find((item) => item.id === id);
    const today = index === habitDays.length - 1;
    if (today && view?.completedToday && !existing?.count) return;
    const row = await habitCheckin(habit, key, existing);
    const count = today && !view?.completedToday ? (existing?.count ?? 0) + 1 : existing?.count ? 0 : 1;
    await upsertEntity('habitCheckin', row.id, { ...row, count });
  }

  /** Toggles one calendar day's check-in. Today steps toward the daily target; other days flip on/off. */
  async function toggleHabitDate(id: string, date: string) {
    const habit = allHabitRecords.find((item) => item.id === id);
    const today = dayKey(habitDays[habitDays.length - 1] ?? now);
    if (!habit || date > today) return;
    const existing = checkins.find((item) => item.habitId === id && item.checkinDate === date);
    const target = habit.frequency?.type === 'weekly' ? 1 : Math.max(1, habit.targetCount);
    const current = existing?.count ?? 0;
    const count = date === today ? (current < target ? current + 1 : 0) : (current > 0 ? 0 : target);
    const row = await habitCheckin(habit, date, existing);
    await upsertEntity('habitCheckin', row.id, { ...row, count });
  }

  async function saveHabit(input: { id?: string; name: string; category: string; color: string; schedule: HabitSchedule; targetCount: number; reminderTime: string | null }) {
    const name = input.name.trim();
    if (!name) throw new Error(t('workspace.habitNameRequired'));
    const previous = input.id ? allHabitRecords.find((item) => item.id === input.id) : undefined;
    const body = {
      name, colorHex: input.color,
      frequency: encodeSchedule(input.schedule, previous?.frequency, input.category.trim() || undefined),
      targetCount: Math.min(20, Math.max(1, Math.round(input.targetCount))),
      reminderTime: input.reminderTime || null,
    };
    const id = previous?.id ?? crypto.randomUUID();
    await upsertEntity('habit', id, previous ? body : { ...body, icon: 'sparkles', sortOrder: nextSortOrder(allHabitRecords), archivedAt: null });
    return id;
  }

  async function setHabitArchived(id: string, archived: boolean) {
    await upsertEntity('habit', id, { archivedAt: archived ? new Date().toISOString() : null });
  }

  async function removeHabit(id: string) {
    await deleteEntity('habit', id);
  }

  async function addHabit(habit: Omit<HabitView, 'id'>) {
    const count = habit.targetCount ?? (Number(habit.targetLabel.match(/\d+/)?.[0]) || 1);
    const frequency = habit.schedule
      ? encodeSchedule(habit.schedule, undefined, habit.category)
      : { type: /周|\bweek(?:ly)?\b/i.test(habit.targetLabel) ? 'weekly' : 'daily', category: habit.category };
    await upsertEntity('habit', crypto.randomUUID(), {
      name: habit.name, colorHex: habit.color, icon: 'sparkles', frequency,
      targetCount: Math.min(100, count), reminderTime: null, sortOrder: nextSortOrder(habitRecords), archivedAt: null,
    });
  }

  return {
    habitDays,
    allHabits,
    habits,
    checkins,
    skippedHabitRecords,
    toggleHabit,
    toggleHabitDate,
    saveHabit,
    setHabitArchived,
    removeHabit,
    addHabit,
  };
}
