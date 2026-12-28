import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { Habit } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { HabitListPane } from './HabitListPane';

beforeEach(() => {
  useI18nStore.getState().setLanguage('en-US');
});

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
});

describe('HabitListPane heading hierarchy', () => {
  it('wraps the Habits view title in an h1 while keeping the tab switcher as a button control', () => {
    const onTab = vi.fn();
    render(
      <HabitListPane
        habits={[]}
        days={[new Date('2026-12-21T00:00:00')]}
        checkins={[]}
        selectedId={null}
        tab="active"
        onTab={onTab}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toContain('Habits');

    const switcher = screen.getByRole('button', { name: /Habits/ });
    expect(heading.contains(switcher)).toBe(true);
    expect(switcher.getAttribute('aria-haspopup')).toBe('menu');
    expect(switcher.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(switcher);
    expect(switcher.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Archived' }));
    expect(onTab).toHaveBeenCalledWith('archived');
  });
});

describe('HabitListPane multi-daily partial progress', () => {
  const days = [new Date('2026-12-21T00:00:00')];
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

  it('renders a partial progress ring, aria-pressed=false, 1/2 badge, and keeps DayRing and total at 0 for 1/2', () => {
    const habit: Habit = {
      id: 'h1',
      name: 'Drink water',
      category: 'Health',
      targetLabel: 'Daily · 2 times per day',
      color: '#1E7E45',
      streak: 0,
      bestStreak: 0,
      completedToday: false,
      targetCount: 2,
      weekHistory: [false],
      weekProgress: [{ count: 1, target: 2, state: 'partial' }],
      note: 'Today 1/2',
    };

    const { container } = render(
      <HabitListPane
        habits={[habit]}
        days={days}
        checkins={[baseCheckin]}
        selectedId={null}
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    expect(screen.getByText('Today 1/2')).toBeTruthy();
    expect(screen.getByText(/0 total · 🔥 0-day streak/)).toBeTruthy();
    expect(container.querySelector('[data-ring-state="pending"]')).not.toBeNull();

    const checkinButton = screen.getByRole('button', { name: /Check in for Drink water/ });
    expect(checkinButton.getAttribute('aria-pressed')).toBe('false');
    expect(checkinButton.getAttribute('data-checkin-state')).toBe('partial');
    expect(checkinButton.querySelector('svg')).not.toBeNull();
  });

  it('renders a solid complete checkmark, aria-pressed=true, and increments DayRing and total at 2/2', () => {
    const habit: Habit = {
      id: 'h1',
      name: 'Drink water',
      category: 'Health',
      targetLabel: 'Daily · 2 times per day',
      color: '#1E7E45',
      streak: 1,
      bestStreak: 1,
      completedToday: true,
      targetCount: 2,
      weekHistory: [true],
      weekProgress: [{ count: 2, target: 2, state: 'complete' }],
      note: 'Today 2/2',
    };

    const { container } = render(
      <HabitListPane
        habits={[habit]}
        days={days}
        checkins={[{ ...baseCheckin, count: 2 }]}
        selectedId={null}
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    expect(screen.getByText('Today 2/2')).toBeTruthy();
    expect(screen.getByText(/1 total · 🔥 1-day streak/)).toBeTruthy();
    expect(container.querySelector('[data-ring-state="done"]')).not.toBeNull();

    const checkinButton = screen.getByRole('button', { name: /Check in for Drink water/ });
    expect(checkinButton.getAttribute('aria-pressed')).toBe('true');
    expect(checkinButton.getAttribute('data-checkin-state')).toBe('complete');
  });
});
