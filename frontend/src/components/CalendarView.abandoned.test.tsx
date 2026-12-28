import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types/domain';
import { currentDate, toIso } from '../features/tasks/taskData';
import { AgendaView } from '../features/calendar/AgendaView';
import { calendarOffset, type CalendarBlock } from '../features/calendar/calendarData';

const mocks = vi.hoisted(() => ({
  tasks: [] as unknown[],
  abandoned: [] as unknown[],
  empty: [] as unknown[],
  preferences: { weekColorMode: 'project', weekViewColor: null, weekViewOpacity: 0.85 } as Record<string, unknown>,
}));

vi.mock('../runtime', () => ({
  useEntities: (type: string) => {
    if (type === 'task') return [...mocks.tasks, ...mocks.abandoned];
    return mocks.empty;
  },
  usePreferences: () => mocks.preferences,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  updatePreferences: vi.fn(async () => ''),
  upsertEntity: vi.fn(async () => ''),
}));

import { CalendarView } from './CalendarView';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function abandonedTask(id: string): Task {
  return {
    id, userId: 'user', title: id, status: 'abandoned', priority: 0, createdAt: '2026-01-01',
    sortOrder: 0, tagIds: [], reminderOffsets: [],
    dueAt: toIso(`${currentDate()}T14:00`),
    startAt: toIso(`${currentDate()}T14:00`),
    endAt: toIso(`${currentDate()}T15:00`),
  } as unknown as Task;
}

describe('CalendarView abandoned block interaction', () => {
  let container: HTMLElement;
  let root: Root;
  const onOpenTask = vi.fn();
  const onCreateTask = vi.fn();

  async function mount() {
    mocks.abandoned = [abandonedTask('ab1')];
    mocks.tasks = [];
    await act(async () => root.render(
      <CalendarView isDark={false} isMobile={false} onCreateTask={onCreateTask} onOpenTask={onOpenTask} />,
    ));
  }

  const abandonedBlock = () => container.querySelector<HTMLElement>('[data-abandoned-block]');

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    onOpenTask.mockClear();
    onCreateTask.mockClear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('renders an abandoned block in the time grid', async () => {
    await mount();
    expect(abandonedBlock()).not.toBeNull();
  });

  it('click on abandoned block opens task detail and does not trigger quick-create', async () => {
    await mount();
    const block = abandonedBlock()!;
    await act(async () => {
      block.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onOpenTask).toHaveBeenCalledOnce();
    expect(onOpenTask).toHaveBeenCalledWith('ab1');
    expect(onCreateTask).not.toHaveBeenCalled();
  });

  it('stops pointerdown from bubbling out of an abandoned block', async () => {
    await mount();
    const block = abandonedBlock()!;
    const onPointerDown = vi.fn();
    document.addEventListener('pointerdown', onPointerDown);
    try {
      await act(async () => {
        block.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }));
      });
      expect(onPointerDown).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('pointerdown', onPointerDown);
    }
  });

  it('a full pointer click opens the task without triggering quick-create', async () => {
    await mount();
    const block = abandonedBlock()!;
    await act(async () => {
      block.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }));
      block.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }));
      block.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onOpenTask).toHaveBeenCalledWith('ab1');
    expect(onCreateTask).not.toHaveBeenCalled();
  });

  it('uses semantic --text-muted token for AgendaView abandoned time and icon', async () => {
    const now = new Date();
    const todayIndex = calendarOffset(now);
    const task = abandonedTask('ab-agenda');
    const block: CalendarBlock = {
      task,
      dayIndex: todayIndex,
      allDay: false,
      range: { start: 14 * 60, end: 15 * 60 },
      color: '#5B8DEF',
      opacity: 0.85,
      label: 'Work',
    };
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    await act(async () => root.render(
      <AgendaView
        byDay={new Map()}
        abandonedByDay={new Map([[todayIndex, [block]]])}
        now={now}
        isDark={false}
        isMobile={false}
        opacityFor={(opacity) => opacity}
        onOpenTask={onOpenTask}
        onRestoreTask={vi.fn()}
      />,
    ));

    const timeSpan = [...container.querySelectorAll('span')].find((el) => el.textContent === '14:00–15:00');
    const banIcon = container.querySelector('svg[aria-label]');
    expect(timeSpan).toBeDefined();
    expect(banIcon).toBeTruthy();
    expect(timeSpan?.className).toContain('text-[color:var(--text-muted)]');
    expect(timeSpan?.className).not.toContain('text-[#A8ADB5]');
    expect(banIcon?.getAttribute('class')).toContain('text-[color:var(--text-muted)]');
    expect(banIcon?.getAttribute('class')).not.toContain('text-[#A8ADB5]');
  });

  it('uses semantic --text-muted token for [data-fold-control] in calendar-events.css', () => {
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../features/calendar/calendar-events.css'),
      'utf8',
    );
    expect(css).toMatch(/\[data-fold-control\]\s*\{[^}]*color:\s*var\(--text-muted\);/);
    expect(css).not.toContain('#A1A1AA');
    expect(css).not.toContain('#5E6270');
  });
});
