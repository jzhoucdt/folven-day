import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LiveAnnouncer, resetLiveAnnouncer } from '../../components/LiveAnnouncer';
import { useI18nStore } from '../../i18n';
import type { StatsWidgetConfig } from '../../types/domain';
import { formatDay, recentDays } from '../../utils/viewData';
import { BarWidget, HeatmapWidget } from './StatsWidgets';
import type { StatsContext } from './statsCanvas';

const now = new Date(2026, 11, 21, 12, 0, 0);
const ctx: StatsContext = {
  now,
  tasks: [],
  focusLogs: [{
    id: 'f-1', taskTitle: 'Deep work', mode: 'pomodoro', timestamp: now.toISOString(), durationMinutes: 25,
  }],
  habits: [],
  checkins: [],
  customLists: [],
};

const bar: StatsWidgetConfig = {
  id: 'w-bar', type: 'bar', metric: 'focus_minutes', color: '#4A7BD0', range: 7, span: 1, title: 'Focus',
};
const heatmap: StatsWidgetConfig = {
  id: 'w-heat', type: 'heatmap', metric: 'focus_minutes', color: '#2E8B57', span: 2, title: 'Focus',
};

beforeEach(() => {
  resetLiveAnnouncer();
  useI18nStore.getState().setLanguage('en-US');
});
afterEach(() => {
  cleanup();
  resetLiveAnnouncer();
  useI18nStore.getState().setLanguage('system');
});

describe('StatsWidgets accessibility', () => {
  it.each([
    { Widget: BarWidget, widget: bar, days: 7 },
    { Widget: HeatmapWidget, widget: heatmap, days: 16 * 7 },
  ])('announces $widget.type focus and selection without announcing hover', ({ Widget, widget, days }) => {
    const { container } = render(<><LiveAnnouncer /><Widget widget={widget} ctx={ctx} /></>);
    const liveRegion = screen.getByRole('status');
    expect(container.querySelectorAll('button[aria-pressed="false"]')).toHaveLength(days);
    expect(liveRegion.textContent).toBe('');

    const oldestDay = recentDays(now, days)[0] ?? now;
    const oldestLabel = `${formatDay(oldestDay)}: 0 min`;
    const oldest = screen.getByLabelText(oldestLabel, { selector: 'button' });
    fireEvent.mouseEnter(oldest);
    expect(liveRegion.textContent).toBe('');
    fireEvent.mouseLeave(oldest);

    fireEvent.focus(oldest);
    expect(liveRegion.textContent).toBe(oldestLabel);
    fireEvent.blur(oldest);

    const todayLabel = `${formatDay(now)}: 25 min`;
    const today = screen.getByLabelText(todayLabel, { selector: 'button' });
    fireEvent.click(today);
    expect(today.getAttribute('aria-pressed')).toBe('true');
    expect(liveRegion.textContent).toBe(todayLabel);
  });

  it.each([
    { Widget: BarWidget, widget: bar, days: 7 },
    { Widget: HeatmapWidget, widget: heatmap, days: 16 * 7 },
  ])('switches the $widget.type widget to a keyboard-scrollable semantic table and back', ({ Widget, widget, days }) => {
    const { container } = render(<Widget widget={widget} ctx={ctx} />);

    const toggle = screen.getByLabelText('Show table', { selector: 'button' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('table')).toBeNull();
    toggle.focus();
    fireEvent.click(toggle);

    expect(screen.getByRole('button', { name: 'Show chart', expanded: true })).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
    const region = screen.getByRole('region', { name: 'Focus time' });
    expect(region.id).toBe(toggle.getAttribute('aria-controls'));
    expect(region.tabIndex).toBe(0);

    const table = within(region).getByRole('table', { name: 'Focus time' });
    expect(within(table).getByRole('columnheader', { name: 'Date' }).getAttribute('scope')).toBe('col');
    expect(within(table).getByRole('columnheader', { name: 'Focus time' }).getAttribute('scope')).toBe('col');
    expect(table.querySelectorAll('tbody th[scope="row"]')).toHaveLength(days);
    expect(table.querySelector('tbody tr:last-child td')?.textContent).toBe('25 min');
    expect(container.querySelector('button[aria-pressed]')).toBeNull();

    fireEvent.click(toggle);
    expect(screen.getByLabelText('Show table', { selector: 'button' })).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelectorAll('button[aria-pressed="false"]')).toHaveLength(days);
  });

  it('animates bar chart columns via scaleY with a 0.04 minimum scale', () => {
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0);
    const barCtx: StatsContext = {
      ...ctx,
      focusLogs: [
        { id: 'f-max', taskTitle: 'Long session', mode: 'pomodoro', timestamp: now.toISOString(), durationMinutes: 200 },
        { id: 'f-tiny', taskTitle: 'Tiny session', mode: 'pomodoro', timestamp: yesterday.toISOString(), durationMinutes: 1 },
      ],
    };
    const { container } = render(<BarWidget widget={bar} ctx={barCtx} />);
    const bars = container.querySelectorAll<HTMLSpanElement>('[data-bar-value]');
    expect(bars).toHaveLength(2);
    expect(bars[0]?.style.transform).toBe('scaleY(0.04)');
    expect(bars[0]?.style.height).toBe('');
    expect(bars[1]?.style.transform).toBe('scaleY(1)');
    expect(bars[1]?.style.height).toBe('');
  });
});
