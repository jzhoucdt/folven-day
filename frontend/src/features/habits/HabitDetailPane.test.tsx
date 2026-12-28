import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { Habit } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { HabitDetailPane } from './HabitDetailPane';

const NOW = new Date(2026, 11, 21, 9, 0, 0);

const baseCheckin: HabitCheckin = {
  id: 'c1',
  userId: 'u1',
  habitId: 'h1',
  checkinDate: '2026-12-21',
  count: 1,
  timezone: 'UTC',
  note: null,
  version: 1,
  createdAt: '2026-12-21T00:00:00Z',
  updatedAt: '2026-12-21T00:00:00Z',
  deletedAt: null,
};

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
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
  };
}

describe('HabitDetailPane multi-daily partial progress', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('shows 1/2 badge, partial ring, aria-pressed=false, and 0 days stats on a partial check-in', () => {
    render(
      <HabitDetailPane
        habit={makeHabit()}
        checkins={[baseCheckin]}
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
        habit={makeHabit({ streak: 1, bestStreak: 1, completedToday: true, note: 'Today 2/2' })}
        checkins={[{ ...baseCheckin, count: 2 }]}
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
