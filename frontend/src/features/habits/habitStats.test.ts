import { describe, expect, it } from 'vitest';
import type { HabitCheckin } from '../../types/domain';
import { checkinDates, checkinRowsByDate, habitDayState, monthStats } from './habitStats';

const baseMeta = {
  userId: 'user-1',
  version: 1,
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
  deletedAt: null,
  timezone: 'UTC',
  note: null,
};

describe('habitStats multi-daily three-state helpers', () => {
  it('classifies pending, partial, and complete counts', () => {
    expect(habitDayState(0, 2)).toBe('pending');
    expect(habitDayState(-1, 2)).toBe('pending');
    expect(habitDayState(1, 2)).toBe('partial');
    expect(habitDayState(2, 2)).toBe('complete');
    expect(habitDayState(3, 2)).toBe('complete');
    expect(habitDayState(1, 1)).toBe('complete');
  });

  it('excludes partial check-ins from checkinDates and monthStats while preserving them in checkinRowsByDate', () => {
    const checkins: HabitCheckin[] = [
      { ...baseMeta, id: 'c1', habitId: 'h1', checkinDate: '2026-06-01', count: 1 },
      { ...baseMeta, id: 'c2', habitId: 'h1', checkinDate: '2026-06-02', count: 2 },
      { ...baseMeta, id: 'c3', habitId: 'h1', checkinDate: '2026-06-03', count: 0 },
      { ...baseMeta, id: 'c4', habitId: 'h2', checkinDate: '2026-06-02', count: 2 },
    ];

    const allRows = checkinRowsByDate(checkins, 'h1');
    expect([...allRows.keys()]).toEqual(['2026-06-01', '2026-06-02']);

    const completed = checkinDates(checkins, 'h1', 2);
    expect([...completed.keys()]).toEqual(['2026-06-02']);

    const month = new Date(2026, 5, 1);
    const now = new Date(2026, 5, 4);
    expect(monthStats(completed, month, now, 2)).toEqual({
      prefix: '2026-06',
      monthDone: 1,
      rate: 25,
    });
    // Even if passed all positive rows, monthStats still requires count >= target
    expect(monthStats(allRows, month, now, 2)).toEqual({
      prefix: '2026-06',
      monthDone: 1,
      rate: 25,
    });
  });
});
