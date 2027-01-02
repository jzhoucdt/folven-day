// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';

const mocks = vi.hoisted(() => ({
  tasks: [] as unknown[],
  tags: [] as unknown[],
  empty: [] as unknown[],
  preferences: { weekColorMode: 'tag', weekViewColor: null, weekViewOpacity: 0.85 } as Record<string, unknown>,
}));

vi.mock('../runtime', () => ({
  useEntities: (type: string) => (type === 'task' ? mocks.tasks : type === 'tag' ? mocks.tags : mocks.empty),
  usePreferences: () => mocks.preferences,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  updatePreferences: vi.fn(async () => ''),
  upsertEntity: vi.fn(async () => ''),
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

import { CalendarView, nextWholeHourRange } from './CalendarView';

describe('CalendarView create actions, mobile 3-day default, grouped views, and tag-theme guidance', () => {
  beforeEach(() => {
    mocks.tasks = [];
    mocks.tags = [];
    useI18nStore.getState().setLanguage('en-US');
    HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('computes the next upcoming whole hour range including late-night midnight rollover', () => {
    const day = { dateObj: new Date(2026, 11, 21), dateStr: '2026-12-21' };
    expect(nextWholeHourRange(day, new Date(2026, 11, 21, 9, 25))).toMatchObject({
      date: '2026-12-21',
      startTime: '10:00',
      endTime: '11:00',
      endDate: undefined,
    });
    expect(nextWholeHourRange(day, new Date(2026, 11, 21, 22, 10))).toMatchObject({
      date: '2026-12-21',
      startTime: '23:00',
      endTime: '00:00',
      endDate: '2026-12-22',
    });
    expect(nextWholeHourRange(day, new Date(2026, 11, 21, 23, 45))).toMatchObject({
      date: '2026-12-21',
      startTime: '23:00',
      endTime: '00:00',
      endDate: '2026-12-22',
    });
  });

  it('defaults mobile Calendar to 3-day multiDay view and keeps desktop on 7-day week view', () => {
    const { container: desktopContainer, unmount } = render(
      <CalendarView isDark={false} isMobile={false} onCreateTask={vi.fn()} onOpenTask={vi.fn()} onAddTask={vi.fn()} />,
    );
    expect(desktopContainer.querySelectorAll('.calendar-week-header .calendar-week-day')).toHaveLength(7);
    expect(screen.getByRole('button', { name: 'Week view' })).toBeTruthy();
    unmount();

    const { container: mobileContainer } = render(
      <CalendarView isDark={false} isMobile onCreateTask={vi.fn()} onOpenTask={vi.fn()} onAddTask={vi.fn()} />,
    );
    expect(mobileContainer.querySelectorAll('.calendar-week-header .calendar-week-day')).toHaveLength(3);
  });

  it('renders a primary + New button on desktop cold start that opens CalendarQuickCreate with a 1-hour slot', () => {
    render(
      <CalendarView isDark={false} isMobile={false} onCreateTask={vi.fn()} onOpenTask={vi.fn()} onAddTask={vi.fn()} />,
    );

    const newButton = screen.getByRole('button', { name: 'New' });
    fireEvent.click(newButton);

    expect(screen.getByRole('heading', { name: 'New time block' })).toBeTruthy();
    expect(screen.getByText(/\d{4}-\d{2}-\d{2} · \d{2}:00–\d{2}:00/)).toBeTruthy();
  });

  it('groups the 8 view modes into Primary views and More views without removing any mode', () => {
    render(
      <CalendarView isDark={false} isMobile={false} onCreateTask={vi.fn()} onOpenTask={vi.fn()} onAddTask={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Week view' }));
    const menu = screen.getByRole('menu', { name: 'Switch calendar view' });

    const primaryGroup = within(menu).getByRole('group', { name: 'Primary views' });
    const moreGroup = within(menu).getByRole('group', { name: 'More views' });

    expect(within(primaryGroup).getAllByRole('menuitemradio').map((item) => item.textContent?.trim())).toEqual([
      'Day view',
      'Week view',
      'Month view',
      'Agenda view',
    ]);
    expect(within(moreGroup).getAllByRole('menuitemradio').map((item) => item.textContent?.trim())).toEqual([
      'Multi-day view',
      'Multi-week view',
      'Timeline',
      'Year view',
    ]);
  });

  it('shows actionable + Schedule task buttons in empty Agenda and Timeline views that open CalendarQuickCreate', () => {
    render(
      <CalendarView isDark={false} isMobile={false} onCreateTask={vi.fn()} onOpenTask={vi.fn()} onAddTask={vi.fn()} />,
    );

    // Switch to Agenda view
    fireEvent.click(screen.getByRole('button', { name: 'Week view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Agenda view' }));
    expect(screen.getByText('Nothing scheduled for today')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule task' }));
    expect(screen.getByRole('heading', { name: 'New time block' })).toBeTruthy();
    const [cancelButton] = screen.getAllByRole('button', { name: 'Cancel' });
    expect(cancelButton).toBeTruthy();
    if (cancelButton) fireEvent.click(cancelButton);

    // Switch to Timeline view
    fireEvent.click(screen.getByRole('button', { name: 'Agenda view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Timeline' }));
    expect(screen.getByText('Nothing scheduled in these 14 days')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule task' }));
    expect(screen.getByRole('heading', { name: 'New time block' })).toBeTruthy();
  });

  it('explains why color themes are disabled when zero tags exist and focuses the new tag input via Create tag', () => {
    render(
      <CalendarView isDark={false} isMobile={false} onCreateTask={vi.fn()} onOpenTask={vi.fn()} onAddTask={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Colors and tags' }));
    expect(screen.getByText('Create a tag to unlock color themes')).toBeTruthy();

    const createTagButton = screen.getByRole('button', { name: 'Create tag' });
    const newTagInput = screen.getByRole('textbox', { name: 'Add a tag…' });
    expect(document.activeElement).not.toBe(newTagInput);

    fireEvent.click(createTagButton);
    expect(document.activeElement).toBe(newTagInput);
  });

  it('renders localized zh-CN copy for create actions, grouped views, and tag-theme guidance', () => {
    useI18nStore.getState().setLanguage('zh-CN');
    render(
      <CalendarView isDark={false} isMobile={false} onCreateTask={vi.fn()} onOpenTask={vi.fn()} onAddTask={vi.fn()} />,
    );

    expect(screen.getByRole('button', { name: '新建' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '周视图' }));
    expect(screen.getByRole('group', { name: '常用视图' })).toBeTruthy();
    expect(screen.getByRole('group', { name: '更多视图' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitemradio', { name: '日程视图' }));
    expect(screen.getByRole('button', { name: '安排任务' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '色彩与标签' }));
    expect(screen.getByText('创建标签后即可解锁配色主题')).toBeTruthy();
    expect(screen.getByRole('button', { name: '创建标签' })).toBeTruthy();
  });
});
