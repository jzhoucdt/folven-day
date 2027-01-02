import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { Habit } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { HabitListPane } from './HabitListPane';

const DAYS = [
  new Date('2026-12-20T00:00:00'),
  new Date('2026-12-21T00:00:00'),
];

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'habit-1',
    name: 'Read 20 minutes',
    category: 'other',
    targetLabel: 'Once per day',
    color: '#5A4FD8',
    streak: 0,
    bestStreak: 0,
    completedToday: false,
    weekHistory: [false, false],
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
    createdAt: `${checkinDate}T08:00:00Z`,
    updatedAt: `${checkinDate}T08:00:00Z`,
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

  it('closes the header menu on Escape and outside mousedown', () => {
    render(
      <HabitListPane
        habits={[]}
        days={[new Date('2026-12-21T00:00:00')]}
        checkins={[]}
        selectedId={null}
        tab="active"
        onTab={vi.fn()}
        onSelect={vi.fn()}
        onToggleDate={vi.fn()}
        onAdd={vi.fn()}
      />,
    );

    const switcher = screen.getByRole('button', { name: /Habits/ });
    fireEvent.click(switcher);
    expect(screen.getByRole('menu', { name: /Habits/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: /Habits/ })).toBeNull();

    fireEvent.click(switcher);
    expect(screen.getByRole('menu', { name: /Habits/ })).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu', { name: /Habits/ })).toBeNull();
  });
});

it('displays reminder times compactly on habit cards only when set', () => {
  render(
    <HabitListPane
      habits={[
        makeHabit({ id: 'h1', name: 'Plan the day', reminderTime: '09:00:00' }),
        makeHabit({ id: 'h2', name: 'Refill water bottle', reminderTime: null }),
      ]}
      days={DAYS}
      checkins={[]}
      selectedId="h1"
      tab="active"
      onTab={vi.fn()}
      onSelect={vi.fn()}
      onToggleDate={vi.fn()}
      onAdd={vi.fn()}
    />,
  );

  expect(screen.getByText('09:00')).toBeTruthy();
  const secondCard = screen.getByText('Refill water bottle').closest('button')!;
  expect(secondCard.textContent).not.toContain('09:00');
  expect(secondCard.querySelector('svg')).toBeNull();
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

describe('HabitListPane DayRing and check-in motion', () => {
  it('keeps a single persistent progress circle across pending, partial, and done states while preserving none hatched branch', () => {
    const { container, rerender } = render(
      <HabitListPane
        habits={[]}
        days={DAYS}
        checkins={[]}
        selectedId={null}
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    // No habits scheduled -> 'none' hatched branch
    const noneRing = container.querySelectorAll('[data-ring-state]')[1];
    expect(noneRing?.getAttribute('data-ring-state')).toBe('none');
    expect(noneRing?.querySelector('pattern')).not.toBeNull();
    expect(noneRing?.querySelector('[data-ring-progress="true"]')).toBeNull();

    // Pending (0/2)
    const habitA = makeHabit({ id: 'h1', name: 'Read', weekHistory: [false, false] });
    const habitB = makeHabit({ id: 'h2', name: 'Walk', color: '#2DBE60', weekHistory: [false, false] });
    rerender(
      <HabitListPane
        habits={[habitA, habitB]}
        days={DAYS}
        checkins={[]}
        selectedId="h1"
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    const todayRing = container.querySelectorAll('[data-ring-state]')[1];
    expect(todayRing?.getAttribute('data-ring-state')).toBe('pending');
    expect(todayRing?.getAttribute('title')).toBe('0/2');
    const pendingCircle = todayRing?.querySelector('[data-ring-progress="true"]');
    expect(pendingCircle).not.toBeNull();

    // Partial (1/2)
    rerender(
      <HabitListPane
        habits={[{ ...habitA, weekHistory: [false, true], streak: 1 }, habitB]}
        days={DAYS}
        checkins={[]}
        selectedId="h1"
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    expect(todayRing?.getAttribute('data-ring-state')).toBe('partial');
    expect(todayRing?.getAttribute('title')).toBe('1/2');
    const partialCircle = todayRing?.querySelector('[data-ring-progress="true"]');
    expect(partialCircle).toBe(pendingCircle);

    // Done (2/2)
    rerender(
      <HabitListPane
        habits={[
          { ...habitA, weekHistory: [false, true], streak: 1 },
          { ...habitB, weekHistory: [false, true], streak: 1 },
        ]}
        days={DAYS}
        checkins={[]}
        selectedId="h1"
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    expect(todayRing?.getAttribute('data-ring-state')).toBe('done');
    expect(todayRing?.getAttribute('title')).toBe('2/2');
    const doneCircle = todayRing?.querySelector('[data-ring-progress="true"]');
    expect(doneCircle).toBe(pendingCircle);
    expect(todayRing?.querySelector('svg[aria-label="Completed"] path')).not.toBeNull();

    // Back to pending (0/2) -> still the exact same progress circle DOM node
    rerender(
      <HabitListPane
        habits={[habitA, habitB]}
        days={DAYS}
        checkins={[]}
        selectedId="h1"
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    expect(todayRing?.getAttribute('data-ring-state')).toBe('pending');
    expect(todayRing?.querySelector('[data-ring-progress="true"]')).toBe(pendingCircle);
  });

  it('renders habit check-in state with habit color, checkmark SVG, and streak updates under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const onToggleDate = vi.fn();
    const onSelect = vi.fn();
    const habit = makeHabit({ id: 'h1', name: 'Meditate', color: '#E05A47', streak: 2, weekHistory: [false, true] });
    const checkins: HabitCheckin[] = [makeCheckin('c1', 'h1', '2026-12-21')];

    try {
      const { rerender } = render(
        <HabitListPane
          habits={[habit]}
          days={DAYS}
          checkins={checkins}
          selectedId="h1"
          tab="active"
          onTab={() => {}}
          onSelect={onSelect}
          onToggleDate={onToggleDate}
          onAdd={() => {}}
        />,
      );

      const checkedBtn = screen.getByRole('button', { name: 'Check in for Meditate on Dec 21' });
      expect(checkedBtn.getAttribute('aria-pressed')).toBe('true');
      const circle = checkedBtn.querySelector('span');
      expect(circle?.style.backgroundColor).toBe('rgb(224, 90, 71)');
      expect(checkedBtn.querySelector('svg path')).not.toBeNull();

      const uncheckedBtn = screen.getByRole('button', { name: 'Check in for Meditate on Dec 20' });
      expect(uncheckedBtn.getAttribute('aria-pressed')).toBe('false');
      expect(uncheckedBtn.querySelector('svg')).toBeNull();

      fireEvent.click(uncheckedBtn);
      expect(onToggleDate).toHaveBeenCalledWith('h1', '2026-12-20');
      expect(onSelect).not.toHaveBeenCalled();

      // Update streak and checkins to verify NumericPulse renders updated text
      rerender(
        <HabitListPane
          habits={[{ ...habit, streak: 3, weekHistory: [true, true] }]}
          days={DAYS}
          checkins={[...checkins, makeCheckin('c2', 'h1', '2026-12-20')]}
          selectedId="h1"
          tab="active"
          onTab={() => {}}
          onSelect={onSelect}
          onToggleDate={onToggleDate}
          onAdd={() => {}}
        />,
      );

      const streak = screen.getByText(/3-day streak/);
      expect(streak.style.transform).not.toContain('scale');
      expect(streak.style.opacity).not.toBe('0.72');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
