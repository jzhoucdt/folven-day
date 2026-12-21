// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StatsView } from './StatsView';
import { BarWidget, HeatmapWidget } from '../features/stats/StatsWidgets';
import type { StatsContext } from '../features/stats/statsCanvas';
import { useI18nStore } from '../i18n';
import type { StatsWidgetConfig } from '../types/domain';
import { dayKey, formatDay, recentDays } from '../utils/viewData';

const NOW = new Date(2026, 11, 21, 9, 0, 0);

function baseContext(overrides: Partial<StatsContext> = {}): StatsContext {
  return {
    tasks: [],
    habits: [],
    focusLogs: [],
    customLists: [],
    checkins: [],
    now: NOW,
    ...overrides,
  };
}

describe('StatsView sync mode subtitle and zero-data charts', () => {
  beforeEach(() => {
    localStorage.clear();
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    useI18nStore.getState().setLanguage('system');
  });

  it('shows local-storage subtitle when syncMode is local and sync subtitle when connected', () => {
    const { rerender } = render(
      <StatsView
        tasks={[]}
        habits={[]}
        focusLogs={[]}
        customLists={[]}
        checkins={[]}
        now={NOW}
        syncMode="local"
      />,
    );

    expect(screen.getByText('Arrange focus, task, and habit charts. Your layout is saved on this device.')).toBeTruthy();

    rerender(
      <StatsView
        tasks={[]}
        habits={[]}
        focusLogs={[]}
        customLists={[]}
        checkins={[]}
        now={NOW}
        syncMode="cloud"
      />,
    );

    expect(screen.getByText('Arrange focus, task, and habit charts. Your layout syncs across devices.')).toBeTruthy();

    rerender(
      <StatsView
        tasks={[]}
        habits={[]}
        focusLogs={[]}
        customLists={[]}
        checkins={[]}
        now={NOW}
        syncMode="self-hosted"
      />,
    );

    expect(screen.getByText('Arrange focus, task, and habit charts. Your layout syncs across devices.')).toBeTruthy();
  });

  it('renders a flat baseline and zero-data message in BarWidget when all values are zero', () => {
    const widget: StatsWidgetConfig = {
      id: 'bar-focus',
      type: 'bar',
      title: 'Daily focus time',
      metric: 'focus_minutes',
      color: '#5A4FD8',
      range: 7,
      span: 2,
    };

    const { container } = render(<BarWidget widget={widget} ctx={baseContext()} />);

    expect(screen.getByText('Focus time · Select a day for details')).toBeTruthy();
    expect(screen.getByText('No focus time recorded yet')).toBeTruthy();
    expect(container.querySelectorAll('[data-bar-value]')).toHaveLength(0);
  });

  it('renders bars only for positive days and supports click/tap toggle and keyboard focus in BarWidget', () => {
    const days = recentDays(NOW, 7);
    const smallDay = days[2]!;
    const largeDay = days[6]!;
    const widget: StatsWidgetConfig = {
      id: 'bar-focus',
      type: 'bar',
      title: 'Daily focus time',
      metric: 'focus_minutes',
      color: '#5A4FD8',
      range: 7,
      span: 2,
    };

    const { container } = render(
      <BarWidget
        widget={widget}
        ctx={baseContext({
          focusLogs: [
            { id: 'f-1', taskTitle: 'Deep work', mode: 'pomodoro', timestamp: smallDay.toISOString(), durationMinutes: 1 },
            { id: 'f-2', taskTitle: 'Deep work', mode: 'pomodoro', timestamp: largeDay.toISOString(), durationMinutes: 100 },
          ],
        })}
      />,
    );

    // Only the 2 days with positive values render colored bars; the smaller positive bar keeps 4% minimum height
    const bars = container.querySelectorAll<HTMLElement>('[data-bar-value]');
    expect(bars).toHaveLength(2);
    expect(bars[0]!.style.height).toBe('4%');
    expect(bars[1]!.style.height).toBe('100%');

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(7);

    // Keyboard focus previews that day's details
    fireEvent.focus(buttons[2]!);
    expect(screen.getByText(`${formatDay(smallDay)} · 1 min`)).toBeTruthy();
    fireEvent.blur(buttons[2]!);
    expect(screen.getByText('Focus time · Select a day for details')).toBeTruthy();

    // Click pins the selection, second click clears it
    fireEvent.click(buttons[6]!);
    expect(buttons[6]!.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(`${formatDay(largeDay)} · 100 min`)).toBeTruthy();

    fireEvent.click(buttons[6]!);
    expect(buttons[6]!.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Focus time · Select a day for details')).toBeTruthy();
  });

  it('supports click/tap toggle and keyboard focus in HeatmapWidget', () => {
    const targetDay = recentDays(NOW, 7)[6]!;
    const widget: StatsWidgetConfig = {
      id: 'heat-habits',
      type: 'heatmap',
      title: 'Habit check-in heatmap',
      metric: 'habit_checkins',
      color: '#2DBE60',
      span: 2,
    };

    render(
      <HeatmapWidget
        widget={widget}
        ctx={baseContext({
          checkins: [
            {
              id: 'c-1',
              userId: 'user-1',
              habitId: 'h-1',
              checkinDate: dayKey(targetDay),
              timezone: 'UTC',
              count: 1,
              note: '',
              version: 1,
              createdAt: targetDay.toISOString(),
              updatedAt: targetDay.toISOString(),
              deletedAt: null,
            },
          ],
        })}
      />,
    );

    expect(screen.getByText('Habit check-ins · Select a day for details')).toBeTruthy();

    const cells = screen.getAllByRole('button');
    const lastCell = cells[cells.length - 1]!;

    // Focus previews value
    fireEvent.focus(lastCell);
    expect(screen.getByText(`${formatDay(targetDay)} · 1 items`)).toBeTruthy();
    fireEvent.blur(lastCell);
    expect(screen.getByText('Habit check-ins · Select a day for details')).toBeTruthy();

    // Click pins selection, second click clears it
    fireEvent.click(lastCell);
    expect(lastCell.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(`${formatDay(targetDay)} · 1 items`)).toBeTruthy();

    fireEvent.click(lastCell);
    expect(lastCell.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Habit check-ins · Select a day for details')).toBeTruthy();
  });
});
