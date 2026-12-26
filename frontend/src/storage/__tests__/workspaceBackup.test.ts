import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { DailyOSDB } from '../db';
import { LOCAL_USER_ID } from '../localWorkspace';
import { exportWorkspaceBackup, importLocalWorkspaceBackup, importWorkspaceBackupForAccount } from '../workspaceBackup';

const stamp = '2026-12-20T00:00:00.000Z';
const entity = (id: string, fields: Record<string, unknown> = {}) => ({ id, createdAt: stamp, updatedAt: stamp, deletedAt: null, ...fields });
const backup = (entries: { type: string; entity: unknown }[]) => JSON.stringify({ format: 'folven-day-workspace', version: 1, entries });

describe('workspace backup import', () => {
  let target: DailyOSDB | undefined;
  afterEach(async () => { await target?.delete(); target = undefined; });

  it('imports account data with consistent collision remaps and queued upserts', async () => {
    target = new DailyOSDB(`DailyOSDB-backup-${crypto.randomUUID()}`);
    const ids = { project: 'project-1', tag: 'tag-1', task: 'task-1', comment: 'comment-1', habit: 'habit-1', checkin: 'checkin-1', focus: 'focus-1', filter: 'filter-1' };
    await target.projects.put(entity(ids.project, { userId: 'account-b', version: 1, name: 'Existing', parentId: null, colorHex: null, icon: null, sortOrder: 0, isFolder: false }) as never);
    const content = backup([
      { type: 'project', entity: entity(ids.project, { name: 'Imported', parentId: null, colorHex: null, icon: null, sortOrder: 0, isFolder: false }) },
      { type: 'tag', entity: entity(ids.tag, { name: 'Work', colorHex: null, opacity: 1, sortOrder: 0 }) },
      { type: 'task', entity: entity(ids.task, { title: 'Task', projectId: ids.project, content: null, priority: 1, status: 'todo', isPinned: true, isAllDay: false, startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [ids.tag], reminderOffsets: [], sortOrder: 0 }) },
      { type: 'taskComment', entity: entity(ids.comment, { taskId: ids.task, content: 'Note', kind: 'comment' }) },
      { type: 'focusSession', entity: entity(ids.focus, { taskId: ids.task, mode: 'pomodoro', status: 'completed', actualSeconds: 120, startedAt: stamp, endedAt: stamp, plannedMinutes: 25, note: null }) },
      { type: 'habit', entity: entity(ids.habit, { name: 'Read', frequency: {}, targetCount: 1, icon: null, colorHex: null, reminderTime: null, sortOrder: 0, archivedAt: null }) },
      { type: 'habitCheckin', entity: entity(ids.checkin, { habitId: ids.habit, checkinDate: '2026-12-20', timezone: 'Asia/Shanghai', count: 1, note: null }) },
      { type: 'smartFilter', entity: entity(ids.filter, { name: 'Filtered', query: { projectId: ids.project, tagIds: [ids.tag] }, icon: null, colorHex: null, sortOrder: 0 }) },
    ]);

    const count = await importWorkspaceBackupForAccount(content, 'account-b', target);
    const project = (await target.projects.toArray()).find((row) => row.name === 'Imported')!;
    const tag = (await target.tags.toArray())[0]!;
    const task = (await target.tasks.toArray())[0]!;
    const comment = (await target.taskComments.toArray())[0]!;
    const focus = (await target.focusSessions.toArray())[0]!;
    const habit = (await target.habits.toArray())[0]!;
    const checkin = (await target.habitCheckins.toArray())[0]!;
    const filter = (await target.smartFilters.toArray())[0]!;
    expect(count).toBe(8);
    expect(project.id).not.toBe(ids.project);
    for (const imported of [project, tag, task, comment, focus, habit, checkin, filter]) {
      expect(imported).toMatchObject({ userId: 'account-b', version: 0 });
    }
    expect(task).toMatchObject({ projectId: project.id, tagIds: [tag.id], userId: 'account-b', version: 0, isPinned: true });
    expect(comment.taskId).toBe(task.id);
    expect(focus.taskId).toBe(task.id);
    expect(checkin.habitId).toBe(habit.id);
    expect(filter.query).toEqual({ projectId: project.id, tagIds: [tag.id] });
    const queued = await target.outbox.toArray();
    expect(queued).toHaveLength(8);
    expect(queued.every((entry) => entry.op === 'upsert' && entry.status === 'pending' && entry.baseVersion === null)).toBe(true);
    expect(queued.find(({ entityId }) => entityId === task.id)?.payload).toMatchObject({ isPinned: true });
    expect(queued.map(({ entityType, entityId }) => `${entityType}:${entityId}`).sort()).toEqual(expect.arrayContaining([
      `project:${project.id}`, `tag:${tag.id}`, `task:${task.id}`, `taskComment:${comment.id}`, `habitCheckin:${checkin.id}`, `smartFilter:${filter.id}`,
    ]));
  });

  it.each(['json', 'csv'] as const)('round trips a pinned task and accepts a legacy task from a %s backup', async (format) => {
    const source = new DailyOSDB(`DailyOSDB-pin-source-${crypto.randomUUID()}`);
    target = new DailyOSDB(`DailyOSDB-pin-target-${crypto.randomUUID()}`);
    const fields = {
      userId: LOCAL_USER_ID, title: 'Task', projectId: null, content: null, priority: 1, status: 'todo',
      isAllDay: false, startAt: null, endAt: null, dueAt: null, completedAt: null,
      timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0, version: 0,
    };
    try {
      await source.tasks.bulkAdd([entity('pinned', { ...fields, isPinned: true }), entity('legacy', fields)] as never[]);
      const content = await exportWorkspaceBackup(format, source);
      expect(await importLocalWorkspaceBackup(content, target)).toBe(2);
      expect((await target.tasks.get('pinned'))?.isPinned).toBe(true);
      expect((await target.tasks.get('legacy'))?.isPinned ?? false).toBe(false);
    } finally {
      await source.delete();
    }
  });

  it('validates account backups and preserves offline import behavior', async () => {
    target = new DailyOSDB(`DailyOSDB-backup-${crypto.randomUUID()}`);
    await expect(importWorkspaceBackupForAccount('{"format":"other"}', 'account-b', target)).rejects.toThrow('Invalid workspace backup');
    const content = backup([{ type: 'tag', entity: entity('tag-offline', { name: 'Offline', colorHex: null, opacity: 1, sortOrder: 0 }) }]);
    expect(await importLocalWorkspaceBackup(content, target)).toBe(1);
    expect(await importLocalWorkspaceBackup(content, target)).toBe(0);
    expect((await target.tags.get('tag-offline'))?.userId).toBe(LOCAL_USER_ID);
    expect(await target.outbox.count()).toBe(0);
  });
});
