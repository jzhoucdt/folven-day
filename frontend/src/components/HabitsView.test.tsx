import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HabitsView } from './HabitsView';
import { useI18nStore } from '../i18n';
import type { Habit } from '../types';
import { recentDays } from '../utils/viewData';

const NOW = new Date(2026, 11, 21, 9, 0, 0);
const DAYS = recentDays(NOW, 7);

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

function renderHabits(habits: Habit[]) {
  return render(
    <HabitsView habits={habits} days={DAYS} checkins={[]} now={NOW} onToggleDate={vi.fn()}
      onSaveHabit={vi.fn()} onSetArchived={vi.fn()} onDeleteHabit={vi.fn()} />,
  );
}

describe('HabitsView adaptive empty states', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(min-width: 1024px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
    vi.unstubAllGlobals();
  });

  it('centers the empty state and opens the form from its visible creation button', () => {
    const { container } = renderHabits([]);
    expect(screen.queryByText('Select a habit to see its details')).toBeNull();
    expect(container.querySelector('.max-w-xl.mx-auto')).not.toBeNull();
    expect(screen.getByText('No active habits yet')).toBeTruthy();
    expect(screen.getByText('Track daily routines and build streaks over time.')).toBeTruthy();
    const create = screen.getByText('New habit').closest('button');
    expect(create).not.toBeNull();
    fireEvent.click(create!);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('collapses the detail pane without a creation prompt on the empty archived tab', () => {
    renderHabits([makeHabit()]);
    fireEvent.click(screen.getByRole('button', { name: /Habits/i }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Archived' }));
    expect(screen.getByText('No archived habits')).toBeTruthy();
    expect(screen.queryByText('Select a habit to see its details')).toBeNull();
    expect(screen.queryByText('New habit')).toBeNull();
  });

  it('preserves the desktop split pane for active habits', () => {
    const { container } = renderHabits([makeHabit()]);
    expect(container.querySelector('.max-w-\\[460px\\]')).not.toBeNull();
    expect(screen.getAllByText('Read 20 minutes').length).toBeGreaterThanOrEqual(2);
  });

  it('closes HabitFrequencyPicker on Escape and outside mousedown while keeping HabitFormDialog open', () => {
    renderHabits([]);
    fireEvent.click(screen.getAllByRole('button', { name: 'New habit' })[0]!);
    const formDialog = screen.getByRole('dialog', { name: 'New habit' });
    expect(formDialog).toBeTruthy();

    const freqTrigger = document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(freqTrigger).not.toBeNull();
    fireEvent.click(freqTrigger!);
    expect(screen.getByRole('dialog', { name: /Repeat frequency/i })).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Repeat frequency/i })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'New habit' })).toBeTruthy();

    fireEvent.click(freqTrigger!);
    expect(screen.getByRole('dialog', { name: /Repeat frequency/i })).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('textbox'));
    expect(screen.queryByRole('dialog', { name: /Repeat frequency/i })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'New habit' })).toBeTruthy();
  });

  it('displays saved reminders in both panes and selects the requested habit', async () => {
    const onConsume = vi.fn();
    render(
      <HabitsView
        habits={[
          makeHabit({ id: 'habit-1', name: 'Read 20 minutes', reminderTime: '21:00' }),
          makeHabit({ id: 'habit-2', name: 'Plan the day', reminderTime: '09:00:00' }),
        ]}
        days={DAYS}
        checkins={[]}
        now={NOW}
        requestedHabitId="habit-2"
        onConsumeRequestedHabit={onConsume}
        onToggleDate={vi.fn()}
        onSaveHabit={vi.fn()}
        onSetArchived={vi.fn()}
        onDeleteHabit={vi.fn()}
      />,
    );
    expect(onConsume).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.getAllByText('09:00')).toHaveLength(2);
      expect(screen.getAllByText('21:00')).toHaveLength(1);
    });
  });

  it.each([false, true])('switches the desktop detail pane with reduced motion = %s', async (reduced) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1024px)' || (reduced && query === '(prefers-reduced-motion: reduce)'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const habits = [
      makeHabit({ id: 'habit-1', name: 'Read 20 minutes', targetLabel: '20 mins daily' }),
      makeHabit({ id: 'habit-2', name: 'Morning run', targetLabel: '5km daily', color: '#2DBE60' }),
    ];

    render(
      <HabitsView habits={habits} days={DAYS} checkins={[]} now={NOW} onToggleDate={vi.fn()}
        onSaveHabit={vi.fn()} onSetArchived={vi.fn()} onDeleteHabit={vi.fn()} />,
    );

    expect(screen.getByRole('heading', { level: 2, name: 'Read 20 minutes' })).toBeTruthy();

    const morningCardBtn = screen.getByText('Morning run').closest('button');
    expect(morningCardBtn).not.toBeNull();
    if (morningCardBtn) fireEvent.click(morningCardBtn);
    const newHeading = () => screen.getByRole('heading', { level: 2, name: 'Morning run' });
    if (reduced) {
      expect(newHeading()).toBeTruthy();
    } else {
      await waitFor(() => expect(newHeading()).toBeTruthy());
    }
    expect(screen.queryByRole('heading', { level: 2, name: 'Read 20 minutes' })).toBeNull();
  });
});
