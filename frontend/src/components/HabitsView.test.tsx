// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HabitsView } from './HabitsView';
import { useI18nStore } from '../i18n';
import type { Habit } from '../types';
import { recentDays } from '../utils/viewData';

const NOW = new Date(2026, 11, 21, 9, 0, 0);
const DAYS = recentDays(NOW, 7);

function mockDesktopMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'habit-1',
    name: 'Read 20 minutes',
    category: 'other',
    targetLabel: 'Once per day',
    color: '#5A4FD8',
    streak: 3,
    bestStreak: 5,
    completedToday: false,
    weekHistory: [false, false, false, false, false, false, false],
    archived: false,
    note: '',
    ...overrides,
  };
}

describe('HabitsView adaptive empty states', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
    mockDesktopMatchMedia(true);
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
    vi.restoreAllMocks();
  });

  it('collapses the desktop detail pane, centers the empty state, and opens HabitFormDialog from the primary button', () => {
    const { container } = render(
      <HabitsView
        habits={[]}
        days={DAYS}
        checkins={[]}
        now={NOW}
        onToggleDate={vi.fn()}
        onSaveHabit={vi.fn()}
        onSetArchived={vi.fn()}
        onDeleteHabit={vi.fn()}
      />,
    );

    // No blank docked right detail pane
    expect(screen.queryByText('Select a habit to see its details')).toBeNull();
    // Centered empty container without split-pane max-w-[460px] constraint
    expect(container.querySelector('.max-w-xl.mx-auto')).not.toBeNull();
    expect(container.querySelector('.max-w-\\[460px\\]')).toBeNull();

    // Device-agnostic empty copy and primary creation button
    expect(screen.getByText('No active habits yet')).toBeTruthy();
    expect(screen.getByText('Track daily routines and build streaks over time.')).toBeTruthy();
    const ctaButton = screen.getAllByRole('button', { name: 'New habit' }).find((btn) => btn.textContent?.includes('New habit'));
    expect(ctaButton).toBeTruthy();

    fireEvent.click(ctaButton!);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('shows a centered empty state without a creation CTA on the archived tab', () => {
    render(
      <HabitsView
        habits={[makeHabit({ id: 'h-active', archived: false })]}
        days={DAYS}
        checkins={[]}
        now={NOW}
        onToggleDate={vi.fn()}
        onSaveHabit={vi.fn()}
        onSetArchived={vi.fn()}
        onDeleteHabit={vi.fn()}
      />,
    );

    // Switch to archived tab
    fireEvent.click(screen.getByRole('button', { name: /Habits/i }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Archived' }));

    expect(screen.getByText('No archived habits')).toBeTruthy();
    expect(screen.queryByText('No active habits yet')).toBeNull();
    expect(screen.queryByText('Select a habit to see its details')).toBeNull();
    // Only the header + icon button should have aria-label="New habit", no visible CTA button in empty card
    const buttonsWithText = screen.getAllByRole('button').filter((btn) => btn.textContent?.includes('New habit'));
    expect(buttonsWithText).toHaveLength(0);
  });

  it('preserves the desktop split-pane layout when at least one active habit exists', () => {
    const { container } = render(
      <HabitsView
        habits={[makeHabit()]}
        days={DAYS}
        checkins={[]}
        now={NOW}
        onToggleDate={vi.fn()}
        onSaveHabit={vi.fn()}
        onSetArchived={vi.fn()}
        onDeleteHabit={vi.fn()}
      />,
    );

    expect(container.querySelector('.max-w-\\[460px\\]')).not.toBeNull();
    expect(screen.getAllByText('Read 20 minutes').length).toBeGreaterThanOrEqual(2);
  });
});
