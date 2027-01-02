import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const bar: StatsWidgetConfig = {
  id: 'bar-focus', type: 'bar', title: 'Daily focus time', metric: 'focus_minutes', color: '#5A4FD8', range: 7, span: 2,
};
const heatmap: StatsWidgetConfig = {
  id: 'heat-habits', type: 'heatmap', title: 'Habit check-ins', metric: 'habit_checkins', color: '#2DBE60', span: 2,
};

function focusContext() {
  const smallDay = recentDays(NOW, 7)[2]!;
  return baseContext({ focusLogs: [
    { id: 'f-1', taskTitle: 'Deep work', mode: 'pomodoro', timestamp: smallDay.toISOString(), durationMinutes: 1 },
    { id: 'f-2', taskTitle: 'Deep work', mode: 'pomodoro', timestamp: NOW.toISOString(), durationMinutes: 100 },
  ] });
}

describe('StatsView sync mode and chart interactions', () => {
  beforeEach(() => {
    localStorage.clear();
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
    useI18nStore.getState().setLanguage('system');
  });

  it('describes where the layout is saved for each sync mode', () => {
    const props = { ...baseContext(), savedCanvas: [] };
    const { rerender } = render(<StatsView {...props} syncMode="local" />);
    expect(screen.getByText(/Your layout is saved on this device/)).toBeTruthy();
    for (const mode of ['cloud', 'self-hosted'] as const) {
      rerender(<StatsView {...props} syncMode={mode} />);
      expect(screen.getByText(/Your layout syncs across devices/)).toBeTruthy();
    }
  });

  it.each([
    ['focus_minutes', 'No focus time recorded yet', 'Go to Focus', 'focus'],
    ['habit_checkins', 'No habit check-ins recorded yet', 'Go to Habits', 'habits'],
    ['tasks_completed', 'No completed tasks recorded yet', 'Go to Tasks', 'tasks'],
  ])('links the all-zero %s chart to its source instead of prompting for unavailable details', (metric, message, action, tab) => {
    const navigate = vi.fn();
    const { container } = render(<StatsView {...baseContext()} savedCanvas={[{ ...bar, metric }]} onNavigate={navigate} />);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText(/Select a day for details/)).toBeNull();
    expect(container.querySelectorAll('[data-bar-value]')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(navigate).toHaveBeenCalledWith(tab);
  });

  it('does not advertise a missing action when navigation is unavailable', () => {
    render(<BarWidget widget={bar} ctx={baseContext()} />);
    expect(screen.getByText('No focus time recorded yet')).toBeTruthy();
    expect(screen.queryByText(/Select a day|Go to/)).toBeNull();
  });

  it('draws only positive values and supports focus previews and click toggling', () => {
    const smallDay = recentDays(NOW, 7)[2]!;
    const largeDay = NOW;
    const { container } = render(<BarWidget widget={bar} ctx={focusContext()} />);
    const bars = container.querySelectorAll<HTMLElement>('[data-bar-value]');
    expect(bars).toHaveLength(2);
    expect(bars[0]!.style.height).toBe('4%');
    expect(bars[1]!.style.height).toBe('100%');

    const buttons = screen.getAllByRole('button', { pressed: false });
    expect(buttons).toHaveLength(7);

    fireEvent.focus(buttons[2]!);
    expect(screen.getByText(`${formatDay(smallDay)} · 1 min`)).toBeTruthy();
    fireEvent.blur(buttons[2]!);
    expect(screen.getByText('Focus time · Select a day for details')).toBeTruthy();

    fireEvent.click(buttons[6]!);
    expect(buttons[6]!.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(`${formatDay(largeDay)} · 100 min`)).toBeTruthy();

    fireEvent.click(buttons[6]!);
    expect(buttons[6]!.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Focus time · Select a day for details')).toBeTruthy();
  });

  it('keeps the same day across 7/14-day ranges and clears a day that leaves the range', () => {
    const ctx = focusContext();
    const chart = (range: 7 | 14) => <BarWidget widget={{ ...bar, range }} ctx={ctx} />;
    const { rerender } = render(chart(7));
    const selected = () => screen.getByRole('button', { name: `${formatDay(NOW)}: 100 min` });
    fireEvent.click(selected());
    rerender(chart(14));
    expect(selected().getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(`${formatDay(NOW)} · 100 min`)).toBeTruthy();
    const oldest = screen.getAllByRole('button', { pressed: false })[0]!;
    fireEvent.click(oldest);
    fireEvent.mouseEnter(oldest);
    rerender(chart(7));
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
    expect(screen.getByText(/Select a day for details/)).toBeTruthy();
    rerender(chart(14));
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
  });

  it('tracks heatmap dates through responsive window changes and clears out-of-range selection', () => {
    let resize: (width: number) => void;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        resize = (width) => callback([{ contentRect: { width } }]);
      }
      observe() {}
      disconnect() {}
    });
    render(<HeatmapWidget widget={heatmap} ctx={baseContext()} />);
    const today = () => screen.getByRole('button', { name: `${formatDay(NOW)}: 0 items` });
    fireEvent.click(today());
    act(() => resize(560));
    expect(today().getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { pressed: false })[0]!);
    act(() => resize(200));
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
    expect(screen.getByText(/Select a day for details/)).toBeTruthy();
  });

  it('exposes labeled native heatmap buttons with keyboard navigation, focus preview and pinning', () => {
    const timestamp = NOW.toISOString();
    const ctx = baseContext({ checkins: [{
      id: 'c-1', userId: 'user-1', habitId: 'h-1', checkinDate: dayKey(NOW), timezone: 'UTC', count: 1,
      note: '', version: 1, createdAt: timestamp, updatedAt: timestamp, deletedAt: null,
    }] });
    render(<HeatmapWidget widget={heatmap} ctx={ctx} />);
    const label = `${formatDay(NOW)}: 1 items`;
    const today = screen.getByRole('button', { name: label });
    expect(today).toBeInstanceOf(HTMLButtonElement);
    expect(today.getAttribute('aria-label')).toBe(label);
    expect(today.tabIndex).toBe(0);
    act(() => today.focus());
    expect(screen.getByText(`${formatDay(NOW)} · 1 items`)).toBeTruthy();
    fireEvent.keyDown(today, { key: 'ArrowUp' });
    const yesterday = screen.getByRole('button', { name: `${formatDay(recentDays(NOW, 2)[0]!)}: 0 items` });
    expect(document.activeElement).toBe(yesterday);
    expect(yesterday.tabIndex).toBe(0);
    expect(today.tabIndex).toBe(-1);
    fireEvent.keyDown(yesterday, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(today);
    fireEvent.click(today, { detail: 0 });
    act(() => today.blur());
    expect(today.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(`${formatDay(NOW)} · 1 items`)).toBeTruthy();
    fireEvent.click(today);
    expect(today.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText(/Select a day for details/)).toBeTruthy();
  });

  it('closes the Add chart menu on Escape and outside mousedown', () => {
    render(<StatsView {...baseContext()} savedCanvas={[bar]} />);
    const trigger = screen.getByRole('button', { name: /Add chart/i });

    fireEvent.click(trigger);
    expect(screen.getByRole('menu', { name: /Add chart/i })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: /Add chart/i })).toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole('menu', { name: /Add chart/i })).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByRole('menu', { name: /Add chart/i })).toBeNull();
  });

  it('positions the undo toast above the mobile bottom navigation bar', () => {
    render(<StatsView {...baseContext()} savedCanvas={[bar]} isMobile />);
    fireEvent.click(screen.getByRole('button', { name: /Restore defaults/i }));
    fireEvent.click(screen.getByRole('button', { name: /Undo last/i }));

    const toast = screen.getByRole('status');
    expect(toast.className).toContain('bottom-20');
    expect(toast.className).toContain('md:bottom-6');
    expect(toast.className.split(/\s+/)).not.toContain('bottom-6');
  });
});
