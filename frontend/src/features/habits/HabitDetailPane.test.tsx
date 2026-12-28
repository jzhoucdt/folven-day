import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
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

function makeCheckin(id: string, habitId: string, checkinDate: string): HabitCheckin {
  return {
    id,
    userId: 'u1',
    habitId,
    checkinDate,
    timezone: 'UTC',
    count: 1,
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
        <MotionConfig reducedMotion="always">
          <HabitDetailPane
            habit={makeHabit({ streak: 3, completedToday: true })}
            checkins={[...checkins, makeCheckin('c2', 'habit-1', '2026-12-21')]}
            now={NOW}
            onToggleDate={onToggleDate}
            onToggleArchive={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
          />
        </MotionConfig>,
      );

      expect(screen.getByRole('button', { name: 'Check in on Dec 21' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByText('3 days')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
