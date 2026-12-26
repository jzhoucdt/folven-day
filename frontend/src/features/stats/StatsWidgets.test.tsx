import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { StatsWidgetConfig } from '../../types/domain';
import { BarWidget, HeatmapWidget } from './StatsWidgets';
import type { StatsContext } from './statsCanvas';

const ctx: StatsContext = {
  now: new Date(2026, 11, 21, 12, 0, 0),
  tasks: [],
  focusLogs: [],
  habits: [],
  checkins: [],
  customLists: [],
};

beforeEach(() => useI18nStore.getState().setLanguage('en-US'));
afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
});

describe('StatsWidgets accessibility', () => {
  it('makes BarWidget bars focusable, updates aria-live only on focus/click, and toggles a semantic table', () => {
    const widget: StatsWidgetConfig = {
      id: 'w-bar', type: 'bar', metric: 'tasks_completed', color: '#4A7BD0', range: 7, span: 1, title: 'Completed',
    };
    const barCtx: StatsContext = {
      ...ctx,
      tasks: [{
        id: 't-1',
        title: 'Ship merge',
        description: '',
        completed: true,
        priority: 'none',
        listId: 'inbox',
        dueDate: '2026-12-21',
        dueLabel: '',
        lunarTag: '',
        tags: [],
        subtasks: [],
        comments: [],
        attachments: [],
      }],
    };
    const { container } = render(<BarWidget widget={widget} ctx={barCtx} />);

    const liveRegion = container.querySelector('[aria-live="polite"]');
    expect(liveRegion).not.toBeNull();
    expect(liveRegion?.textContent).toBe('');

    const barButtons = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-label'));
    expect(barButtons).toHaveLength(7);

    // Hovering updates visual readout without spamming aria-live
    fireEvent.mouseEnter(barButtons[0]!);
    expect(liveRegion?.textContent).toBe('');
    fireEvent.mouseLeave(barButtons[0]!);

    // Focusing updates aria-live politely
    fireEvent.focus(barButtons[2]!);
    expect(liveRegion?.textContent).toContain('0 items');

    // Toggling table renders semantic HTML table with headers and 7 data rows
    const toggle = screen.getByRole('button', { name: 'Table' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    const table = screen.getByRole('table');
    expect(table.querySelectorAll('thead th[scope="col"]')).toHaveLength(2);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(7);
  });

  it('makes HeatmapWidget cells focusable, updates aria-live only on focus/click, and toggles a semantic table', () => {
    const widget: StatsWidgetConfig = {
      id: 'w-heat', type: 'heatmap', metric: 'focus_minutes', color: '#2E8B57', span: 2, title: 'Focus',
    };
    const { container } = render(<HeatmapWidget widget={widget} ctx={ctx} />);

    const liveRegion = container.querySelector('[aria-live="polite"]');
    expect(liveRegion).not.toBeNull();
    expect(liveRegion?.textContent).toBe('');

    const cellButtons = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-label'));
    expect(cellButtons.length).toBe(16 * 7);

    // Hovering does not spam aria-live
    fireEvent.mouseEnter(cellButtons[0]!);
    expect(liveRegion?.textContent).toBe('');
    fireEvent.mouseLeave(cellButtons[0]!);

    // Focusing updates aria-live
    fireEvent.focus(cellButtons[1]!);
    expect(liveRegion?.textContent).toContain('0 min');

    // Toggling table renders semantic HTML table
    const toggle = screen.getByRole('button', { name: 'Table' });
    fireEvent.click(toggle);
    const table = screen.getByRole('table');
    expect(table.querySelectorAll('thead th[scope="col"]')).toHaveLength(2);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(16 * 7);
  });
});
