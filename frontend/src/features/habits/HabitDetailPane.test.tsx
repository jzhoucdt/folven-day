import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { Habit } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { HabitDetailPane } from './HabitDetailPane';

const NOW = new Date(2026, 11, 21, 9, 0, 0);

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'habit-1',
    name: 'Read 20 minutes',
    category: 'other',
    targetLabel: 'Once per day',
    color: '#5A4FD8',
    streak: 2,
    bestStreak: 5,
    completedToday: false,
    weekHistory: [false, false, false, false, false, true, false],
    archived: false,
    note: '',
    ...overrides,
  };
}

function makeCheckin(id: string, habitId: string, checkinDate: string, count = 1): HabitCheckin {
  return {
    id,
    userId: 'u1',
    habitId,
    checkinDate,
    timezone: 'UTC',
    count,
    note: null,
    version: 1,
    createdAt: `${checkinDate}T09:00:00Z`,
    updatedAt: `${checkinDate}T09:00:00Z`,
    deletedAt: null,
  };
}

beforeEach(() => {
  useI18nStore.getState().setLanguage('en-US');
});

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
});

describe('HabitDetailPane multi-daily partial progress', () => {
  const multiDailyHabit = (overrides: Partial<Habit> = {}) =>
    makeHabit({
      id: 'h1',
      name: 'Drink water',
      category: 'Health',
      targetLabel: 'Daily · 2 times per day',
      color: '#1E7E45',
      streak: 0,
      bestStreak: 0,
      completedToday: false,
      targetCount: 2,
      weekHistory: [false, false, false, false, false, false, false],
      note: 'Today 1/2',
      ...overrides,
    });

  it('shows 1/2 badge, partial ring, aria-pressed=false, and 0 days stats on a partial check-in', () => {
    render(
      <HabitDetailPane
        habit={multiDailyHabit()}
        checkins={[makeCheckin('c1', 'h1', '2026-12-21', 1)]}
        now={NOW}
        onToggleDate={vi.fn()}
        onToggleArchive={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByText('Today 1/2')).toBeTruthy();
    expect(screen.getAllByText('0 days')).toHaveLength(3);
    expect(screen.getByText('0%')).toBeTruthy();

    const todayCell = screen.getByRole('button', { name: /Check in on Dec 21/ });
    expect(todayCell.getAttribute('aria-pressed')).toBe('false');
    expect(todayCell.getAttribute('data-checkin-state')).toBe('partial');
    expect(todayCell.querySelector('svg')).not.toBeNull();
  });

  it('shows 1 day stats, solid fill, and aria-pressed=true when count reaches target', () => {
    render(
      <HabitDetailPane
        habit={multiDailyHabit({ streak: 1, bestStreak: 1, completedToday: true, note: 'Today 2/2' })}
        checkins={[makeCheckin('c1', 'h1', '2026-12-21', 2)]}
        now={NOW}
        onToggleDate={vi.fn()}
        onToggleArchive={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByText('Today 2/2')).toBeTruthy();
    expect(screen.getAllByText('1 day')).toHaveLength(3);

    const todayCell = screen.getByRole('button', { name: /Check in on Dec 21/ });
    expect(todayCell.getAttribute('aria-pressed')).toBe('true');
    expect(todayCell.getAttribute('data-checkin-state')).toBe('complete');
    expect(todayCell.querySelector('svg')).toBeNull();
  });
});

describe('HabitDetailPane calendar toggles and stat pulses', () => {
  it('toggles past/today calendar dates, disables future dates, and updates stat card metrics', () => {
    const onToggleDate = vi.fn();
    const checkins: HabitCheckin[] = [makeCheckin('c1', 'habit-1', '2026-12-20')];

    const { rerender } = render(
      <HabitDetailPane
        habit={makeHabit()}
        checkins={checkins}
        now={NOW}
        onToggleDate={onToggleDate}
        onToggleArchive={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const doneDay = screen.getByRole('button', { name: 'Check in on Dec 20' });
    expect(doneDay.getAttribute('aria-pressed')).toBe('true');
    expect(doneDay.style.backgroundColor).toBe('rgb(90, 79, 216)');

    const todayBtn = screen.getByRole('button', { name: 'Check in on Dec 21' });
    expect(todayBtn.getAttribute('aria-pressed')).toBe('false');
    expect(todayBtn.hasAttribute('disabled')).toBe(false);
    fireEvent.click(todayBtn);
    expect(onToggleDate).toHaveBeenCalledWith('habit-1', '2026-12-21');

    const futureBtn = screen.getByRole('button', { name: 'Check in on Dec 22' });
    expect(futureBtn.hasAttribute('disabled')).toBe(true);
    fireEvent.click(futureBtn);
    expect(onToggleDate).toHaveBeenCalledTimes(1);

    // Rerender with incremented check-ins and streak under reduced motion
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      rerender(
        <HabitDetailPane
          habit={makeHabit({ streak: 3, completedToday: true })}
          checkins={[...checkins, makeCheckin('c2', 'habit-1', '2026-12-21')]}
          now={NOW}
          onToggleDate={onToggleDate}
          onToggleArchive={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: 'Check in on Dec 21' }).getAttribute('aria-pressed')).toBe('true');
      const streak = screen.getByText('3 days');
      expect(streak.style.transform).not.toContain('scale');
      expect(streak.style.opacity).not.toBe('0.72');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
