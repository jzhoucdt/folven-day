import { afterEach, describe, expect, it } from 'vitest';
import { formatDate, formatDatePreset, useI18nStore } from '../i18n';
import type { Attachment, Habit, HabitCheckin, Subtask, Tag, Task, TaskComment } from '../types/domain';
import {
  createHabitViewIndex,
  createTaskViewIndex,
  dayKey,
  formatDay,
  habitView,
  lunarDay,
  recentDays,
  toTaskView,
} from './viewData';

const baseMeta = {
  userId: 'user-1',
  version: 1,
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
  deletedAt: null,
};

afterEach(() => {
  useI18nStore.getState().setLanguage('system');
});

describe('formatDatePreset parity', () => {
  it.each(['zh-CN', 'en-US'] as const)('matches formatDate output in %s', (locale) => {
    useI18nStore.getState().setLanguage(locale);
    const sample = new Date('2026-06-15T14:35:00');
    expect(formatDatePreset(sample, 'day')).toBe(
      formatDate(sample, { month: 'long', day: 'numeric', weekday: 'short' }),
    );
    expect(formatDatePreset(sample, 'shortDateTime')).toBe(
      formatDate(sample, { year: '2-digit', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    );
    expect(formatDatePreset(sample, 'monthYear')).toBe(
      formatDate(sample, { year: 'numeric', month: 'long' }),
    );
    expect(formatDatePreset(sample, 'weekdayShort')).toBe(formatDate(sample, { weekday: 'short' }));
    expect(formatDay(sample)).toBe(
      formatDate(sample, { month: 'long', day: 'numeric', weekday: 'short' }),
    );
  });
});

describe('toTaskView indexed parity', () => {
  it('matches unindexed toTaskView output for tags, sorted subtasks, comments, attachments, and due labels', () => {
    useI18nStore.getState().setLanguage('en-US');
    const now = new Date('2026-06-15T10:30:00');

    const tags: Tag[] = [
      { ...baseMeta, id: 't1', name: 'Work', colorHex: '#5E8BC7', opacity: 1, sortOrder: 1 },
      { ...baseMeta, id: 't2', name: '#Urgent', colorHex: '#E5484D', opacity: 1, sortOrder: 2 },
    ];

    const tasks: Task[] = [
      {
        ...baseMeta,
        id: 'task-today',
        title: 'Ship release',
        projectId: 'proj-1',
        content: 'Verify checklist',
        priority: 3,
        status: 'todo',
        isAllDay: false,
        startAt: null,
        endAt: null,
        dueAt: '2026-06-15T14:30:00',
        completedAt: null,
        timezone: null,
        rrule: null,
        tagIds: ['t2', 'missing-tag', 't1'],
        reminderOffsets: [15],
        sortOrder: 0,
      },
      {
        ...baseMeta,
        id: 'task-future-1',
        title: 'Plan sprint',
        projectId: null,
        content: null,
        priority: 1,
        status: 'completed',
        isAllDay: true,
        startAt: null,
        endAt: null,
        dueAt: '2026-06-18',
        completedAt: '2026-06-15T09:00:00Z',
        timezone: null,
        rrule: { freq: 'weekly' },
        tagIds: ['t1'],
        reminderOffsets: [],
        sortOrder: 1,
      },
      {
        ...baseMeta,
        id: 'task-future-2',
        title: 'Same day cached task',
        projectId: 'proj-1',
        content: null,
        priority: 0,
        status: 'todo',
        isAllDay: true,
        startAt: null,
        endAt: null,
        dueAt: '2026-06-18',
        completedAt: null,
        timezone: null,
        rrule: null,
        tagIds: [],
        reminderOffsets: [],
        sortOrder: 2,
      },
    ];

    const subtasks: Subtask[] = [
      { ...baseMeta, id: 's2', taskId: 'task-today', title: 'Second step', isCompleted: false, sortOrder: 2 },
      { ...baseMeta, id: 's1', taskId: 'task-today', title: 'First step', isCompleted: true, sortOrder: 1 },
      { ...baseMeta, id: 's3', taskId: 'task-future-1', title: 'Other step', isCompleted: false, sortOrder: 0 },
    ];

    const comments: TaskComment[] = [
      { ...baseMeta, id: 'c2', taskId: 'task-today', content: 'AI summary', kind: 'ai_note', createdAt: '2026-06-15T11:00:00Z' },
      { ...baseMeta, id: 'c1', taskId: 'task-today', content: '完成了任务', kind: 'log', createdAt: '2026-06-15T08:00:00Z' },
      { ...baseMeta, id: 'c3', taskId: 'task-today', content: 'Manual note', kind: 'comment', createdAt: '2026-06-15T12:00:00Z' },
    ];

    const attachments: Attachment[] = [
      { ...baseMeta, id: 'a1', taskId: 'task-today', filename: 'shot.png', mimeType: 'image/png', sizeBytes: 512, sha256: 'abc1' },
      { ...baseMeta, id: 'a2', taskId: 'task-today', filename: 'spec.pdf', mimeType: 'application/pdf', sizeBytes: 4096, sha256: 'abc2' },
      { ...baseMeta, id: 'a3', taskId: 'task-today', filename: 'notes.txt', mimeType: 'text/plain', sizeBytes: 2048, sha256: 'abc3' },
      { ...baseMeta, id: 'a4', taskId: null, filename: 'orphan.txt', mimeType: 'text/plain', sizeBytes: 100, sha256: 'abc4' },
    ];

    const index = createTaskViewIndex(tags, subtasks, comments, attachments, now);

    for (const task of tasks) {
      const expected = toTaskView(task, tags, subtasks, comments, attachments, now);
      const actual = toTaskView(task, tags, subtasks, comments, attachments, now, index);
      expect(actual).toEqual(expected);
    }

    const todayView = toTaskView(tasks[0]!, tags, subtasks, comments, attachments, now, index);
    expect(todayView.tags).toEqual(['#Urgent', '#Work']);
    expect(todayView.subtasks.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(todayView.comments.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    expect(todayView.comments.map((c) => c.type)).toEqual(['activity', 'ai-extract', 'note']);
    expect(todayView.attachments).toEqual([
      { id: 'a1', name: 'shot.png', type: 'image', size: '512 B' },
      { id: 'a2', name: 'spec.pdf', type: 'pdf', size: '4 KB' },
      { id: 'a3', name: 'notes.txt', type: 'doc', size: '2 KB' },
    ]);
    expect(index.dueLabelCache?.get('2026-06-18')).toBe(formatDay(new Date('2026-06-18T12:00:00')));
    expect(index.lunarTagCache?.get('2026-06-18')).toBe(lunarDay(new Date('2026-06-18T12:00:00')));
  });
});

describe('habitView indexed parity', () => {
  it('matches unindexed habitView for daily streaks, weekly streaks, archived flags, and weekHistory', () => {
    useI18nStore.getState().setLanguage('en-US');
    const now = new Date('2026-06-17T12:00:00'); // Wednesday
    const days = recentDays(now, 7);

    const habits: Habit[] = [
      {
        ...baseMeta,
        id: 'h-daily',
        name: 'Hydrate',
        colorHex: '#2DBE60',
        icon: 'sparkles',
        frequency: { type: 'daily', category: 'Health' },
        targetCount: 2,
        reminderTime: '09:00',
        sortOrder: 0,
        archivedAt: null,
      },
      {
        ...baseMeta,
        id: 'h-weekly',
        name: 'Run',
        colorHex: '#5E8BC7',
        icon: 'sparkles',
        frequency: { type: 'weekly', category: 'Fitness' },
        targetCount: 2,
        reminderTime: null,
        sortOrder: 1,
        archivedAt: null,
      },
      {
        ...baseMeta,
        id: 'h-archived',
        name: 'Old habit',
        colorHex: null,
        icon: 'sparkles',
        frequency: { type: 'daily' },
        targetCount: 1,
        reminderTime: null,
        sortOrder: 2,
        archivedAt: '2026-06-01T00:00:00Z',
      },
    ];

    const checkins: HabitCheckin[] = [
      // Daily habit: completed 3 days in a row ending today, plus an earlier 4-day streak
      { ...baseMeta, id: 'c1', habitId: 'h-daily', checkinDate: '2026-06-01', count: 2, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'c2', habitId: 'h-daily', checkinDate: '2026-06-02', count: 2, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'c3', habitId: 'h-daily', checkinDate: '2026-06-03', count: 2, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'c4', habitId: 'h-daily', checkinDate: '2026-06-04', count: 2, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'c5', habitId: 'h-daily', checkinDate: '2026-06-15', count: 2, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'c6', habitId: 'h-daily', checkinDate: '2026-06-16', count: 2, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'c7', habitId: 'h-daily', checkinDate: '2026-06-17', count: 2, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'c8', habitId: 'h-daily', checkinDate: '2026-06-13', count: 0, timezone: 'UTC', note: null },
      // Weekly habit: 2 check-ins previous week (Mon 2026-06-08) and 1 this week (Mon 2026-06-15)
      { ...baseMeta, id: 'w1', habitId: 'h-weekly', checkinDate: '2026-06-09', count: 1, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'w2', habitId: 'h-weekly', checkinDate: '2026-06-11', count: 1, timezone: 'UTC', note: null },
      { ...baseMeta, id: 'w3', habitId: 'h-weekly', checkinDate: '2026-06-16', count: 1, timezone: 'UTC', note: null },
    ];

    const index = createHabitViewIndex(checkins, days);
    expect(index.habitDayKeys).toEqual(days.map((d) => dayKey(d)));

    for (const habit of habits) {
      const expected = habitView(habit, checkins, days);
      const actual = habitView(habit, checkins, days, index);
      expect(actual).toEqual(expected);
    }

    const daily = habitView(habits[0]!, checkins, days, index);
    expect(daily.streak).toBe(3);
    expect(daily.bestStreak).toBe(4);
    expect(daily.completedToday).toBe(true);
    expect(daily.weekHistory).toEqual([false, false, false, false, true, true, true]);

    const weekly = habitView(habits[1]!, checkins, days, index);
    expect(weekly.streak).toBe(1);
    expect(weekly.bestStreak).toBe(1);
    expect(weekly.completedToday).toBe(false);
    expect(weekly.weekHistory).toEqual([true, false, false, false, false, true, false]);
  });

  it('distinguishes pending, partial, and complete days for multi-daily habits', () => {
    useI18nStore.getState().setLanguage('en-US');
    const now = new Date('2026-06-17T12:00:00');
    const days = recentDays(now, 7);
    const hydrate: Habit = {
      ...baseMeta,
      id: 'h-hydrate',
      name: 'Drink water',
      colorHex: '#1E7E45',
      icon: 'sparkles',
      frequency: { type: 'daily' },
      targetCount: 2,
      reminderTime: null,
      sortOrder: 0,
      archivedAt: null,
    };

    const partialCheckins: HabitCheckin[] = [
      { ...baseMeta, id: 'p1', habitId: 'h-hydrate', checkinDate: '2026-06-17', count: 1, timezone: 'UTC', note: null },
    ];
    const partialView = habitView(hydrate, partialCheckins, days);
    expect(partialView.completedToday).toBe(false);
    expect(partialView.streak).toBe(0);
    expect(partialView.note).toBe('Today · 1/2 check-ins');
    expect(partialView.weekHistory).toEqual([false, false, false, false, false, false, false]);
    expect(partialView.weekProgress?.at(-1)).toEqual({ count: 1, target: 2, state: 'partial' });
    expect(partialView.weekProgress?.[0]).toEqual({ count: 0, target: 2, state: 'pending' });

    const completeCheckins: HabitCheckin[] = [
      { ...baseMeta, id: 'p1', habitId: 'h-hydrate', checkinDate: '2026-06-17', count: 2, timezone: 'UTC', note: null },
    ];
    const completeView = habitView(hydrate, completeCheckins, days);
    expect(completeView.completedToday).toBe(true);
    expect(completeView.streak).toBe(1);
    expect(completeView.note).toBe('Today · 2/2 check-ins');
    expect(completeView.weekHistory).toEqual([false, false, false, false, false, false, true]);
    expect(completeView.weekProgress?.at(-1)).toEqual({ count: 2, target: 2, state: 'complete' });
  });
});
