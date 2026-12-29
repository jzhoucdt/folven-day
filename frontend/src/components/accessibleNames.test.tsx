// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { defaultTaskFilter } from '../features/tasks/taskFilters';
import type { Task } from '../types';
import { CalendarQuickCreate } from './CalendarQuickCreate';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { TaskFilterBar } from './TaskFilterBar';
import { TasksView } from './TasksView';
import { FocusTargetPicker } from '../features/focus/FocusTargetPicker';

const calendarMocks = vi.hoisted(() => ({
  tasks: [] as unknown[],
  tags: [{ id: 'tag-1', userId: 'user', name: 'Work', colorHex: '#5B7C99', createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null, version: 1 }] as unknown[],
  empty: [] as unknown[],
  preferences: { weekColorMode: 'tag', weekViewColor: null, weekViewOpacity: 0.85 } as Record<string, unknown>,
}));

vi.mock('../runtime', () => ({
  useEntities: (type: string) => (type === 'task' ? calendarMocks.tasks : type === 'tag' ? calendarMocks.tags : calendarMocks.empty),
  usePreferences: () => calendarMocks.preferences,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  updatePreferences: vi.fn(async () => ''),
  upsertEntity: vi.fn(async () => ''),
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

import { CalendarView } from './CalendarView';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Draft accessibility spec',
    description: 'Check WCAG 2.2 labels',
    completed: false,
    status: 'todo',
    priority: 'medium',
    listId: 'inbox',
    dueDate: '',
    dueLabel: '',
    lunarTag: '',
    tags: [],
    subtasks: [],
    comments: [],
    attachments: [],
    ...overrides,
  };
}

describe('WCAG 2.2 accessible names and form labels', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('TaskFilterBar exposes visible filter summary and match count in button name without aria-label override', () => {
    render(
      <TaskFilterBar
        filter={{ ...defaultTaskFilter, tags: ['#focus'] }}
        onChange={() => {}}
        tagLabels={['#focus']}
        lists={[]}
        matchCount={3}
      />,
    );
    const toggle = screen.getByRole('button', { name: /Task filters.*#focus.*Tasks: 3/i });
    expect(toggle.getAttribute('aria-label')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('TaskDetailDrawer exposes accessible names on header/lightbox buttons and all 5 inputs', () => {
    render(
      <TaskDetailDrawer
        task={makeTask({
          attachments: [
            { id: 'att-1', name: 'sketch.png', type: 'image', url: 'https://example.test/sketch.png', size: '12 KB' },
          ],
        })}
        presentation="docked"
        onClose={() => {}}
        onUpdateTask={() => {}}
        onDeleteTask={() => {}}
      />,
    );

    const moreActions = screen.getByRole('button', { name: 'More actions' });
    expect(moreActions.getAttribute('aria-haspopup')).toBe('menu');
    expect(moreActions.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Delete task' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close details' })).toBeTruthy();

    fireEvent.click(moreActions);
    expect(moreActions.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menuitem', { name: 'Delete task' })).toBeTruthy();
    fireEvent.click(moreActions);

    expect((screen.getByRole('textbox', { name: 'Enter a task title…' }) as HTMLTextAreaElement).value).toBe('Draft accessibility spec');
    expect((screen.getByRole('textbox', { name: 'Add a description, references, or steps…' }) as HTMLTextAreaElement).value).toBe('Check WCAG 2.2 labels');
    expect(screen.getByRole('textbox', { name: 'Add a subtask and press Enter…' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Add a progress update or idea…' })).toBeTruthy();

    // Open tag picker popover to verify the new-tag input label
    fireEvent.click(screen.getByRole('button', { name: /Add tag/i }));
    expect(screen.getByRole('textbox', { name: 'Type a new tag and press Enter' })).toBeTruthy();

    // Open attachment image lightbox to verify the close button name
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge preview' }));
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('CalendarQuickCreate exposes accessible names on all priority buttons', () => {
    render(
      <CalendarQuickCreate
        value={{ date: '2026-12-01', startTime: '09:00', endTime: '10:00', reminderOffsets: [], rrule: null }}
        customLists={[]}
        availableTags={[]}
        onAddTask={() => {}}
        onClose={() => {}}
      />,
    );

    for (const label of ['No priority', 'Low priority', 'Medium priority', 'High priority']) {
      const btn = screen.getByRole('button', { name: label });
      expect(btn.getAttribute('aria-label')).toBe(label);
    }
  });

  it('CalendarView labels mobile timeline zoom slider, tag color pickers, and new tag input', () => {
    render(
      <CalendarView
        isDark={false}
        isMobile
        onCreateTask={() => {}}
        onOpenTask={() => {}}
      />,
    );

    // Open the style/color panel (aria-label: "Color, opacity, and zoom")
    fireEvent.click(screen.getByRole('button', { name: 'Color, opacity, and zoom' }));

    expect(screen.getByRole('slider', { name: 'Timeline zoom' })).toBeTruthy();
    expect(screen.getByLabelText('#Work Tag color')).toBeTruthy();
    expect(screen.getByLabelText('Tag color')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Add a tag…' })).toBeTruthy();
  });

  it.each([
    ['en-US', 'Add a task to “Today”. Press Enter to create…', 'Search tasks or #tags…'],
    ['zh-CN', '添加任务至「今天」，按回车快速创建...', '搜索任务或 #标签...'],
  ] as const)('TasksView names desktop quick-add and search from the visible prompts in %s', (locale, quickAdd, search) => {
    useI18nStore.getState().setLanguage(locale);
    render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onToggleTask={() => {}}
        onAddTask={() => {}}
        onRescheduleTask={async () => ({ count: 0, undo: async () => {} })}
      />,
    );

    for (const prompt of [quickAdd, search]) {
      const input = screen.getByRole('textbox', { name: prompt });
      expect(input.getAttribute('placeholder')).toBe(prompt);
      expect(input).toBe(screen.getByLabelText(prompt));
    }
  });

  it('FocusTargetPicker labels its search input for both tasks and habits tabs', () => {
    render(
      <FocusTargetPicker
        tasks={[]}
        habits={[]}
        target={null}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByLabelText('Search tasks')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Habits' }));
    expect(screen.getByLabelText('Search habits')).toBeTruthy();
  });
});
