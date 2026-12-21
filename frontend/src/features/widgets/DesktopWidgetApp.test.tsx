// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { Task } from '../../types/domain';
import { currentDate } from '../tasks/taskData';

const mocks = vi.hoisted(() => ({
  tasks: [] as Task[],
  sendNativeToast: vi.fn().mockResolvedValue(true),
  toggleCompletion: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../runtime', () => ({
  upsertEntity: vi.fn().mockResolvedValue(undefined),
  useEntities: (type: string) => (type === 'task' ? mocks.tasks : []),
  useUserId: () => 'user-1',
}));

vi.mock('../tasks/taskData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tasks/taskData')>();
  return {
    ...actual,
    toggleCompletion: (...args: unknown[]) => mocks.toggleCompletion(...args),
  };
});

vi.mock('../../native/tauriBridge', () => ({
  getDesktopWidget: vi.fn().mockResolvedValue(undefined),
  getWidgetPinned: vi.fn().mockResolvedValue(false),
  isTauri: () => false,
  onDesktopWidgetOpacity: vi.fn().mockResolvedValue(() => undefined),
  onDesktopWidgetUpdate: vi.fn().mockResolvedValue(() => undefined),
  sendNativeToast: (...args: unknown[]) => mocks.sendNativeToast(...args),
  setWidgetOpacity: vi.fn().mockResolvedValue(undefined),
  setWidgetPinned: vi.fn().mockResolvedValue(undefined),
  showMainWindow: vi.fn().mockResolvedValue(undefined),
}));

import DesktopWidgetApp from './DesktopWidgetApp';

function makeTodayTask(title: string): Task {
  const today = currentDate();
  return {
    id: 'task-1',
    userId: 'user-1',
    projectId: null,
    title,
    content: null,
    priority: 0,
    status: 'todo',
    isAllDay: true,
    startAt: null,
    endAt: null,
    dueAt: `${today}T12:00:00Z`,
    completedAt: null,
    timezone: null,
    rrule: null,
    tagIds: [],
    reminderOffsets: [],
    sortOrder: 0,
    createdAt: `${today}T08:00:00Z`,
    updatedAt: `${today}T08:00:00Z`,
    deletedAt: null,
    version: 1,
  };
}

beforeEach(() => {
  mocks.sendNativeToast.mockClear();
  mocks.toggleCompletion.mockClear();
  mocks.tasks = [makeTodayTask('Review release notes')];
});

afterEach(() => {
  cleanup();
});

describe('DesktopWidgetApp', () => {
  it('sends a native toast with the localized Folven Day title when completing a task', async () => {
    useI18nStore.getState().setLanguage('en-US');
    render(<DesktopWidgetApp />);

    fireEvent.click(screen.getByRole('button', { name: 'Mark task complete' }));

    await waitFor(() => {
      expect(mocks.sendNativeToast).toHaveBeenCalledWith('Folven Day', 'Completed: Review release notes');
    });

    mocks.sendNativeToast.mockClear();
    cleanup();

    useI18nStore.getState().setLanguage('zh-CN');
    render(<DesktopWidgetApp />);

    fireEvent.click(screen.getByRole('button', { name: '标记任务完成' }));

    await waitFor(() => {
      expect(mocks.sendNativeToast).toHaveBeenCalledWith('行板', '已完成：Review release notes');
    });
  });
});
