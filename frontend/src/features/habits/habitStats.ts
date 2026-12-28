import type { HabitDayState } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { dayKey, habitDayState } from '../../utils/viewData';

export { habitDayState };
export type { HabitDayState };

/** Check-in rows with a positive count for one habit, keyed by YYYY-MM-DD. */
export function checkinRowsByDate(checkins: HabitCheckin[], habitId: string): Map<string, HabitCheckin> {
  const rows = new Map<string, HabitCheckin>();
  for (const row of checkins) if (row.habitId === habitId && row.count > 0) rows.set(row.checkinDate, row);
  return rows;
}

/** Completed check-in rows (count >= target) for one habit, keyed by YYYY-MM-DD. */
export function checkinDates(checkins: HabitCheckin[], habitId: string, targetCount = 1): Map<string, HabitCheckin> {
  const target = Math.max(1, targetCount);
  const rows = new Map<string, HabitCheckin>();
  for (const row of checkins) {
    if (row.habitId === habitId && habitDayState(row.count, target) === 'complete') {
      rows.set(row.checkinDate, row);
    }
  }
  return rows;
}

/** Month completed check-in count and completion rate (against days elapsed so far in that month). */
export function monthStats(dates: Map<string, HabitCheckin>, month: Date, now: Date, targetCount = 1) {
  const target = Math.max(1, targetCount);
  const prefix = dayKey(month).slice(0, 7);
  const monthDone = [...dates.entries()].filter(
    ([key, row]) => key.startsWith(prefix) && habitDayState(row.count, target) === 'complete',
  ).length;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const current = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  const elapsed = current ? now.getDate() : month > now ? 0 : length;
  return { prefix, monthDone, rate: elapsed ? Math.min(100, Math.round((monthDone / elapsed) * 100)) : 0 };
}
