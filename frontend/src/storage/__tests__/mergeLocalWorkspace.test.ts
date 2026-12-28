import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { DailyOSDB } from '../db';
import { mergeLocalWorkspace } from '../mergeLocalWorkspace';
import { getLatestLocalSafetyBackup } from '../safetyBackup';
import { LOCAL_USER_ID } from '../localWorkspace';

describe('local workspace merge', () => {
  let source: DailyOSDB | undefined;
  let target: DailyOSDB | undefined;

  afterEach(async () => {
    await source?.delete();
    await target?.delete();
  });

  it('backs up and re-owns local version-zero rows with pending mutations', async () => {
    source = new DailyOSDB(`DailyOSDB-local-merge-source-${crypto.randomUUID()}`);
    target = new DailyOSDB(`DailyOSDB-local-merge-target-${crypto.randomUUID()}`);
    const taskId = crypto.randomUUID();
    await source.tasks.put({
      id: taskId, userId: LOCAL_USER_ID, version: 0, createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z', deletedAt: null,
      projectId: null, title: 'Local task', content: null, priority: 0, status: 'todo', isAllDay: true,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0,
    });
    await source.outbox.add({
      queueId: 1, clientMutationId: crypto.randomUUID(), entityType: 'task', entityId: taskId, op: 'upsert', baseVersion: null,
      payload: { userId: LOCAL_USER_ID, title: 'Local task' }, createdAt: '2026-12-20T00:00:00Z', status: 'pending', retryCount: 0,
    });

    await expect(mergeLocalWorkspace(source, target, 'cloud-user', '["https://cloud.example/", "cloud-user"]').then(() => undefined)).resolves.toBeUndefined();
    const merged = await target.tasks.get(taskId);
    expect(merged).toMatchObject({ userId: 'cloud-user', version: 0, title: 'Local task' });
    expect(await target.outbox.filter((entry) => entry.entityId === taskId).count()).toBe(1);
    expect(await target.outbox.where('status').equals('pending').count()).toBe(1);
    expect(await getLatestLocalSafetyBackup()).toMatchObject({ reason: 'local-merge', nextOwnerUserId: 'cloud-user' });
    expect(await source.syncMeta.get('local-merge')).toMatchObject({ mergeTarget: '["https://cloud.example/", "cloud-user"]' });
    expect(await target.syncMeta.get('local-merge')).toBeUndefined();
  });

  it('allows new unowned local rows into another account and skips rows owned by the previous workspace', async () => {
    source = new DailyOSDB(`DailyOSDB-local-merge-source-${crypto.randomUUID()}`);
    target = new DailyOSDB(`DailyOSDB-local-merge-target-${crypto.randomUUID()}`);
    const workspaceA = '["https://server-a.example/", "account-a"]';
    const workspaceB = '["https://server-b.example/", "account-b"]';
    const baseTask = {
      userId: LOCAL_USER_ID, version: 0, createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z', deletedAt: null,
      projectId: null, content: null, priority: 0 as const, status: 'todo' as const, isAllDay: true,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0,
    };
    await source.tasks.put({ ...baseTask, id: 'account-a-task', title: 'Account A task', offlineWorkspace: workspaceA } as typeof baseTask & { id: string; title: string; offlineWorkspace: string });
    await source.syncMeta.put({ id: 'local-merge', lastSeq: 0, mergeTarget: workspaceA });

    expect(await mergeLocalWorkspace(source, target, 'account-b', workspaceB)).toBe(false);

    await source.tasks.put({ ...baseTask, id: 'new-local-task', title: 'Created after sign out' });
    expect(await mergeLocalWorkspace(source, target, 'account-b', workspaceB)).toBe(true);

    expect(await target.tasks.get('new-local-task')).toMatchObject({ userId: 'account-b', title: 'Created after sign out', version: 0 });
    expect(await target.tasks.get('account-a-task')).toBeUndefined();
    expect(await target.outbox.filter((entry) => entry.entityId === 'new-local-task').count()).toBe(1);
    expect(await source.tasks.get('new-local-task')).toMatchObject({ version: 1 });
    expect(await source.syncMeta.get('local-merge')).toMatchObject({ mergeTarget: workspaceB });
    expect(await target.syncMeta.get('local-merge')).toBeUndefined();
  });
});
