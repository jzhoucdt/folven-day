import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types/domain';
import { currentDate, toIso } from '../features/tasks/taskData';
import { useI18nStore } from '../i18n';

const mocks = vi.hoisted(() => ({
  tasks: [] as unknown[],
  empty: [] as unknown[],
  preferences: { weekColorMode: 'project', weekViewColor: null, weekViewOpacity: 0.85 } as Record<string, unknown>,
}));

vi.mock('../storage/entityHooks', () => ({
  useEntities: (type: string) => (type === 'task' ? mocks.tasks : mocks.empty),
  upsertEntity: vi.fn(async () => ''),
}));
vi.mock('../storage/preferencesStore', () => ({
  usePreferences: () => mocks.preferences,
  updatePreferences: vi.fn(async () => ''),
}));
vi.mock('../lib/describeError', () => ({
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

import { CalendarView } from './CalendarView';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function task(id: string, status: Task['status']): Task {
  return {
    id, userId: 'user', title: id, status, priority: 0, createdAt: '2026-01-01', sortOrder: 0, tagIds: [], reminderOffsets: [],
    dueAt: toIso(`${currentDate()}T10:00`), startAt: toIso(`${currentDate()}T10:00`), endAt: toIso(`${currentDate()}T11:00`),
  } as unknown as Task;
}

describe('CalendarView timeline cards', () => {
  let container: HTMLElement;
  let root: Root;
  const onOpenTask = vi.fn();
  const onToggleTask = vi.fn(async () => {});

  async function mountTasks(tasks: Task[], { withToggle = true, isMobile = false } = {}) {
    mocks.tasks = tasks;
    await act(async () => root.render(
      <CalendarView isDark={false} isMobile={isMobile} onCreateTask={() => {}} onOpenTask={onOpenTask}
        onToggleTask={withToggle ? onToggleTask : undefined} />,
    ));
  }
  const mount = (status: Task['status'], options?: { withToggle?: boolean; isMobile?: boolean }) =>
    mountTasks([task('t1', status)], options);
  const card = () => container.querySelector<HTMLElement>('[data-task-id="t1"]')!;
  const toggle = () => card().querySelector<HTMLButtonElement>('[data-complete-toggle]');

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    onOpenTask.mockClear();
    onToggleTask.mockClear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useI18nStore.getState().setLanguage('system');
  });

  it.each([
    { layout: 'Week view', selector: '.calendar-all-day-chip', visible: 4 },
    { layout: 'Day view', selector: '.calendar-all-day-chip', visible: 4 },
    { layout: 'Month view', selector: '.calendar-event-inline', visible: 3 },
  ])('puts pinned all-day tasks first in $layout and labels the pin icon', async ({ layout, selector, visible }) => {
    useI18nStore.getState().setLanguage('en-US');
    const allDay = { isAllDay: true, startAt: currentDate(), endAt: currentDate(), dueAt: currentDate() };
    await mountTasks([
      { ...task('Regular first', 'todo'), ...allDay },
      { ...task('Closed pin', 'completed'), ...allDay, isPinned: true },
      { ...task('Pinned first', 'todo'), ...allDay, isPinned: true },
      { ...task('Regular second', 'todo'), ...allDay, isPinned: false },
    ]);
    if (layout !== 'Week view') {
      const menu = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Week view');
      expect(menu).toBeTruthy();
      await act(async () => { menu!.click(); });
      const option = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
        .find((item) => item.textContent?.trim() === layout);
      expect(option).toBeTruthy();
      await act(async () => { option!.click(); });
    }

    const rows = [...container.querySelectorAll(selector)];
    expect(rows.map((item) => item.textContent)).toEqual(['Pinned first', 'Regular first', 'Regular second', 'Closed pin'].slice(0, visible));
    expect(rows[0]?.querySelector('[role="img"][aria-label="Pinned"]')).not.toBeNull();
    expect(rows[1]?.querySelector('[role="img"][aria-label="Pinned"]')).toBeNull();
  });

  describe.each([
    { layout: 'desktop', isMobile: false, touchClass: 'touch-none' },
    { layout: 'mobile', isMobile: true, touchClass: 'touch-pan-y' },
  ])('$layout', ({ isMobile, touchClass }) => {
    it('opens the task once on a native click without pointer events', async () => {
      await mount('todo', { isMobile });
      await act(async () => { card().click(); });
      expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('t1');
      expect(onToggleTask).not.toHaveBeenCalled();
    });

    it('applies the layout touch class to the card', async () => {
      await mount('todo', { isMobile });
      expect(card().classList.contains(touchClass)).toBe(true);
    });

    it('completes a todo card without opening the task', async () => {
      await mount('todo', { isMobile });
      const button = toggle();
      expect(button).not.toBeNull();
      expect(button!.getAttribute('aria-pressed')).toBe('false');
      await act(async () => { button!.click(); });
      expect(onToggleTask).toHaveBeenCalledExactlyOnceWith('t1', true);
      expect(onOpenTask).not.toHaveBeenCalled();
    });

    it('ignores clicks inside the resize handle', async () => {
      await mount('todo', { isMobile });
      const grip = card().querySelector<HTMLElement>('[data-resize="end"] span');
      await act(async () => { grip!.click(); });
      expect(onOpenTask).not.toHaveBeenCalled();
      expect(onToggleTask).not.toHaveBeenCalled();
    });
  });

  it('reopens a completed card', async () => {
    await mount('completed');
    const button = toggle();
    expect(button!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onToggleTask).toHaveBeenCalledWith('t1', false);
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it('keeps Enter on the button from opening the drawer', async () => {
    await mount('todo');
    await act(async () => { toggle()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it('renders no toggle button when onToggleTask is absent', async () => {
    await mount('todo', { withToggle: false });
    expect(toggle()).toBeNull();
  });
});
