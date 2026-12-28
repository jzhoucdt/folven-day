import { useMemo } from 'react';
import type { DateTimeRangeValue } from '../components/DateTimeRangeSheet';
import { isDemoMode } from '../demo/demoMode';
import { currentDate, logTaskStatusActivity, nextSortOrder, tagLabel, taskDraft } from '../features/tasks/taskData';
import { emptyTaskRange, rescheduleTaskDay, timingPatch } from '../features/tasks/taskTiming';
import { apiClient } from '../lib/apiClient';
import { getDb } from '../storage/db';
import { useEntities, useTaskEntities, useUserId } from '../storage/entityHooks';
import { getSyncEngine } from '../storage/syncEngine';
import type { TaskView } from '../types';
import type { SyncEntities, SyncEntityType, Tag, Task } from '../types/domain';
import { createTaskViewIndex, priorities, toTaskView } from '../utils/viewData';
import { mapRecordsSafely, type SkippedRecord } from './workspaceHelpers';

export interface UseTasksWorkspaceOptions {
  tags: Tag[];
  dayAnchor: Date;
  locale: string;
  resolveTagIds: (labels: string[]) => Promise<string[]>;
  report: (error: unknown) => void;
}

export function useTasksWorkspace({ tags, dayAnchor, locale, resolveTagIds, report }: UseTasksWorkspaceOptions) {
  const userId = useUserId();
  const database = getDb();
  const sync = getSyncEngine();
  const workspace = apiClient.getWorkspaceKey();

  function upsertEntity<T extends SyncEntityType>(entityType: T, entityId: string, patch: Partial<SyncEntities[T]>) {
    return sync.enqueueMutation({ entityType, entityId, op: 'upsert', payload: { ...patch, userId } });
  }
  function deleteEntity<T extends SyncEntityType>(entityType: T, entityId: string) {
    return sync.enqueueMutation({ entityType, entityId, op: 'delete' });
  }

  const { entities: taskEntities, ready: tasksReady } = useTaskEntities();
  const subtasks = useEntities('subtask');
  const comments = useEntities('taskComment');
  const attachments = useEntities('attachment');

  const records = useMemo(() => [...taskEntities].sort((a, b) => a.sortOrder - b.sortOrder), [taskEntities]);

  const { tasks, skippedTaskRecords } = useMemo(() => {
    void locale;
    const skipped: SkippedRecord[] = [];
    const index = createTaskViewIndex(tags, subtasks, comments, attachments, dayAnchor);
    return {
      tasks: mapRecordsSafely(records, 'task', (task) => toTaskView(task, tags, subtasks, comments, attachments, dayAnchor, index), skipped),
      skippedTaskRecords: skipped,
    };
  }, [records, tags, subtasks, comments, attachments, dayAnchor, locale]);

  async function addTask(task: Omit<TaskView, 'id'>, schedule?: DateTimeRangeValue): Promise<string> {
    const id = crypto.randomUUID();
    const tagIds: string[] = [];
    for (const label of task.tags) {
      const name = label.replace(/^#+/, '').trim();
      if (!name) continue;
      const existing = tags.find((tag) => tagLabel(tag.name).toLowerCase() === tagLabel(name).toLowerCase());
      const tagId = existing?.id ?? crypto.randomUUID();
      if (tagIds.includes(tagId)) continue;
      if (!existing) await upsertEntity('tag', tagId, { name, colorHex: null, opacity: 1, sortOrder: nextSortOrder(tags) + tagIds.length });
      tagIds.push(tagId);
    }
    await upsertEntity('task', id, {
      ...taskDraft(userId, task.title.trim(), task.listId === 'inbox' ? null : task.listId,
        priorities.indexOf(task.priority) as Task['priority'], task.dueDate, tagIds, nextSortOrder(records)),
      content: task.description || null,
      isPinned: task.isPinned ?? false,
      ...timingPatch(schedule ?? { ...emptyTaskRange, date: task.dueDate }, 'create'),
    });
    return id;
  }

  async function toggleTask(id: string, completed?: boolean) {
    const task = await database.tasks.get(id);
    if (!task || task.userId !== userId || task.deletedAt) return;
    const done = completed ?? task.status !== 'completed';
    if (task.status === 'abandoned' && !done) { await setAbandoned(id, false); return; }
    if (done === (task.status === 'completed')) return;
    await upsertEntity('task', id, { status: done ? 'completed' : 'todo', completedAt: done ? new Date().toISOString() : null });
    await logTaskStatusActivity(userId, id, done ? 'completed' : 'reopened').catch(report);
  }

  async function setAbandoned(id: string, abandoned: boolean) {
    const task = await database.tasks.get(id);
    if (!task || task.userId !== userId || task.deletedAt) return;
    const next = abandoned ? 'abandoned' : 'todo';
    if (task.status === next) return;
    await upsertEntity('task', id, { status: next, completedAt: null });
    await logTaskStatusActivity(userId, id, abandoned ? 'abandoned' : 'restored').catch(report);
  }

  const abandonTask = (id: string) => setAbandoned(id, true);
  const reopenTask = (id: string) => setAbandoned(id, false);

  async function updateTask(id: string, patch: Partial<TaskView>, schedule?: DateTimeRangeValue, scheduleKind?: 'due' | 'block') {
    const current = await database.tasks.get(id);
    if (!current || current.userId !== userId || current.deletedAt) return;
    const tagIds = patch.tags ? await resolveTagIds(patch.tags) : undefined;
    const update: Partial<Task> = {
      ...(patch.title?.trim() && patch.title.trim() !== current.title ? { title: patch.title.trim() } : {}),
      ...(patch.description !== undefined && patch.description !== (current.content ?? '') ? { content: patch.description || null } : {}),
      ...(patch.priority === undefined ? {} : { priority: priorities.indexOf(patch.priority) as Task['priority'] }),
      ...(patch.listId === undefined ? {} : { projectId: patch.listId === 'inbox' ? null : patch.listId }),
      ...(patch.isPinned === undefined ? {} : { isPinned: patch.isPinned }),
      ...(tagIds ? { tagIds } : {}),
      ...(schedule ? timingPatch(schedule, scheduleKind ?? 'due', current) : {}),
    };
    if (Object.keys(update).length) await upsertEntity('task', id, update);
    if (patch.completed !== undefined) await toggleTask(id, patch.completed);
    if (patch.status === 'abandoned') await abandonTask(id);
    else if (patch.status === 'todo') await reopenTask(id);
    if (patch.subtasks) {
      const existing = subtasks.filter((row) => row.taskId === id);
      for (const row of existing) {
        if (!patch.subtasks.some((item) => item.id === row.id)) await deleteEntity('subtask', row.id);
      }
      for (const [sortOrder, item] of patch.subtasks.entries()) {
        const row = existing.find((entry) => entry.id === item.id);
        if (!row || row.title !== item.title || row.isCompleted !== item.completed || row.sortOrder !== sortOrder) {
          await upsertEntity('subtask', row?.id ?? crypto.randomUUID(), { taskId: id, title: item.title, isCompleted: item.completed, sortOrder });
        }
      }
    }
    if (patch.comments) {
      for (const item of patch.comments) {
        if (!comments.some((row) => row.id === item.id)) {
          await upsertEntity('taskComment', crypto.randomUUID(), { taskId: id, content: item.content, kind: 'comment' });
        }
      }
    }
  }

  async function rescheduleTasks(ids: string[]) {
    const today = currentDate();
    const changes: { original: Task; patch: Partial<Task> }[] = [];
    try {
      for (const id of ids) {
        const original = await database.tasks.get(id);
        if (original?.userId !== userId || original.deletedAt || original.status !== 'todo') continue;
        const patch = rescheduleTaskDay(original, today);
        await upsertEntity('task', id, patch);
        changes.push({ original, patch });
      }
    } catch (error) {
      if (!changes.length) throw error;
      report(error);
    }
    return {
      count: changes.length,
      undo: async () => {
        for (const { original, patch } of changes) {
          const current = await database.tasks.get(original.id);
          if (!current || current.deletedAt || current.startAt !== patch.startAt || current.endAt !== patch.endAt || current.dueAt !== patch.dueAt) continue;
          await upsertEntity('task', original.id, { startAt: original.startAt, endAt: original.endAt, dueAt: original.dueAt });
        }
      },
    };
  }

  async function uploadAttachments(taskId: string, files: File[]) {
    await database.taskAttachmentUploads.bulkPut(files.map((file) => ({
      id: crypto.randomUUID(), userId, taskId, file, filename: file.name, createdAt: new Date().toISOString(),
    })));
    if (workspace && (isDemoMode() || navigator.onLine)) void sync.refreshSnapshot().catch(() => undefined);
  }

  async function openAttachment(_taskId: string, attachmentId: string) {
    const attachment = attachments.find(({ id }) => id === attachmentId);
    if (!attachment || workspace !== apiClient.getWorkspaceKey()) return;
    const blob = await apiClient.requestBlob(`/files/${encodeURIComponent(attachment.id)}`);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = attachment.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return {
    records,
    tasksReady,
    tasks,
    skippedTaskRecords,
    addTask,
    toggleTask,
    abandonTask,
    reopenTask,
    updateTask,
    rescheduleTasks,
    uploadAttachments,
    openAttachment,
  };
}
