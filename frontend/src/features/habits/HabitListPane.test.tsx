import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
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

  it('displays reminderTime compactly on habit cards only when set', () => {
    render(
      <HabitListPane
        habits={[
          {
            id: 'h1',
            name: 'Plan the day',
            category: 'Daily habits',
            targetLabel: 'Daily',
            color: '#4F78C8',
            streak: 9,
            bestStreak: 9,
            weekHistory: [true],
            completedToday: true,
            reminderTime: '09:00:00',
            note: '',
          },
          {
            id: 'h2',
            name: 'Refill water bottle',
            category: 'Daily habits',
            targetLabel: 'Daily',
            color: '#14858A',
            streak: 3,
            bestStreak: 3,
            weekHistory: [false],
            completedToday: false,
            reminderTime: null,
            note: '',
          },
        ]}
        days={[new Date('2026-12-21T00:00:00')]}
        checkins={[]}
        selectedId="h1"
        tab="active"
        onTab={() => {}}
        onSelect={() => {}}
        onToggleDate={() => {}}
        onAdd={() => {}}
      />,
    );

    expect(screen.getByText('09:00')).toBeTruthy();
    const secondCard = screen.getByText('Refill water bottle').closest('button')!;
    expect(secondCard.textContent).not.toContain('09:00');
    expect(secondCard.querySelector('svg')).toBeNull();
  });
});
