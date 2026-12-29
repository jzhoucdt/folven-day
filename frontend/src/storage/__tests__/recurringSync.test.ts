import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../lib/apiClient';
import type { Task } from '../../types/domain';
import { DailyOSDB } from '../db';
import { LOCAL_USER_ID } from '../localWorkspace';
import { mergeLocalWorkspace } from '../mergeLocalWorkspace';
import { SyncEngine } from '../syncEngine';

const parentId = '123e4567-e89b-42d3-a456-426614174000';
const subtaskId = '123e4567-e89b-42d3-a456-426614174001';
const nextId = '945b1cd0-2461-55d3-9660-3e69d21a5dad';
const scheduled = '2026-11-30T16:00:00.000Z';
const completedAt = '2026-12-01T04:30:00.000Z';
const rule = { freq: 'yearly', interval: 1, bymonth: 12, bymonthday: 1 };
const token = `header.${btoa(JSON.stringify({ sub: 'account', sid: 'session' }))}.signature`;

function parent(userId: string): Task {
  return {
    id: parentId, userId, title: 'Review', projectId: 'list', content: 'Notes', priority: 2,
    isPinned: true, isAllDay: true, timezone: 'Asia/Shanghai', sortOrder: 6, status: 'todo',
    dueAt: scheduled, startAt: null, endAt: null, completedAt: null, rrule: rule, tagIds: ['tag'],
    reminderOffsets: [0, 5], version: userId === LOCAL_USER_ID ? 0 : 1,
    createdAt: scheduled, updatedAt: scheduled, deletedAt: null,
  };
}

describe('recurring task completion in local storage and sync', () => {
  let local: DailyOSDB;
  let account: DailyOSDB;
  let api: ApiClient;
  let sync: SyncEngine;
  const fetcher = vi.fn<typeof fetch>();
  const complete = (engine: SyncEngine) => engine.enqueueMutation({
    entityType: 'task', entityId: parentId, op: 'upsert', payload: { status: 'completed', completedAt },
  });

  beforeEach(() => {
    fetcher.mockReset();
    local = new DailyOSDB('recurrence-local');
    account = new DailyOSDB('recurrence-account');
    api = new ApiClient({ baseUrl: 'https://dailyos.example', fetch: fetcher, persistSession: false });
    sync = new SyncEngine({ db: local, api, workspace: '', debounceMs: 60_000 });
  });

  afterEach(async () => {
    sync.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await Promise.all([local.delete(), account.delete()]);
  });

  it('creates one next task with inherited fields and reset subtasks even on retried completion', async () => {
    await local.tasks.add(parent(LOCAL_USER_ID));
    await local.subtasks.add({
      id: subtaskId, userId: LOCAL_USER_ID, taskId: parentId, title: 'Checklist',
      isCompleted: true, sortOrder: 0, version: 0, createdAt: scheduled, updatedAt: scheduled, deletedAt: null,
    });
    await Promise.all([complete(sync), complete(sync)]);

    expect(await local.tasks.get(parentId)).toMatchObject({ status: 'completed', completedAt });
    expect(await local.tasks.count()).toBe(2);
    expect(await local.tasks.get(nextId)).toMatchObject({
      ...parent(LOCAL_USER_ID), id: nextId, dueAt: '2027-11-30T16:00:00.000Z',
      createdAt: expect.any(String), updatedAt: expect.any(String),
    });
    expect(await local.subtasks.where('taskId').equals(nextId).toArray()).toMatchObject([
      { taskId: nextId, title: 'Checklist', sortOrder: 0, isCompleted: false },
    ]);
    expect((await local.outbox.toArray()).filter((entry) => entry.entityId === nextId)).toHaveLength(1);
    expect(fetcher).not.toHaveBeenCalled();

    await sync.enqueueMutation({ entityType: 'task', entityId: parentId, op: 'upsert', payload: { status: 'todo', completedAt: null } });
    await sync.enqueueMutation({ entityType: 'task', entityId: nextId, op: 'upsert', payload: { isPinned: false, title: 'Edited review' } });
    await complete(sync);
    expect(await local.tasks.count()).toBe(2);
    expect(await local.tasks.get(nextId)).toMatchObject({ isPinned: false, title: 'Edited review' });
  });

  it('carries the completion opt-in and one successor through local-to-account merge', async () => {
    await local.tasks.add(parent(LOCAL_USER_ID));
    await complete(sync);
    await sync.enqueueMutation({ entityType: 'task', entityId: nextId, op: 'upsert', payload: { title: 'Edited successor' } });
    api.setTokens({ accessToken: token, refreshToken: 'refresh' });
    expect(await mergeLocalWorkspace(local, account, 'account', api.getWorkspaceKey())).toBe(true);
    fetcher.mockImplementation(async (_url, options) => {
      const { mutations } = JSON.parse(String(options?.body)) as {
        mutations: { client_mutation_id: string; entity_id: string; payload: Record<string, unknown> }[];
      };
      expect(mutations).toHaveLength(2);
      expect(mutations.find(({ entity_id }) => entity_id === parentId)?.payload).toMatchObject({
        status: 'completed', is_pinned: true, recurrence_handled: true,
      });
      expect(mutations.find(({ entity_id }) => entity_id === nextId)?.payload).toMatchObject({
        title: 'Edited successor', is_pinned: true, user_id: 'account',
      });
      return Response.json({ results: mutations.map(({ client_mutation_id }) => ({ client_mutation_id, status: 'applied', version: 1 })) });
    });
    await new SyncEngine({ db: account, api }).pushOutbox();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await account.outbox.count()).toBe(0);
    expect(await account.tasks.count()).toBe(2);
  });

  it('queues an offline account successor before the completed parent so sync can replay both safely', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    api.setTokens({ accessToken: token, refreshToken: 'refresh' });
    sync = new SyncEngine({ db: account, api, debounceMs: 60_000 });
    await account.tasks.put(parent('account'));
    await complete(sync);
    const queued = await account.outbox.toArray();
    expect(queued.map(({ entityId }) => entityId)).toEqual([nextId, parentId]);
    expect(queued[1]).toMatchObject({ recurrenceHandled: true, baseVersion: 1 });
    expect(await account.tasks.get(nextId)).toMatchObject({ userId: 'account', isPinned: true });
  });

  it('leaves online successor creation to the server and pulls its single pinned result', async () => {
    class Socket extends EventTarget {
      static latest: Socket;
      constructor() { super(); Socket.latest = this; }
      close() {}
    }
    vi.stubGlobal('WebSocket', Socket);
    api.setTokens({ accessToken: token, refreshToken: 'refresh' });
    sync = new SyncEngine({ db: account, api, debounceMs: 60_000 });
    await account.syncMeta.put({ id: 'sync', lastSeq: 1 });
    await account.tasks.put(parent('account'));
    sync.start();
    Socket.latest.dispatchEvent(new Event('open'));
    await complete(sync);
    const queued = await account.outbox.toArray();
    expect(queued.map(({ entityId }) => entityId)).toEqual([parentId]);
    expect(queued[0]?.recurrenceHandled).toBeUndefined();
    expect(await account.tasks.get(nextId)).toBeUndefined();

    fetcher.mockResolvedValueOnce(Response.json({ results: [{
      client_mutation_id: queued[0]!.clientMutationId, status: 'applied', version: 2,
    }] })).mockResolvedValueOnce(Response.json({ last_seq: 2, changes: [
      { entity_type: 'task', entity_id: nextId, op: 'upsert', payload: { id: nextId, version: 1, is_pinned: true, due_at: '2027-11-30T16:00:00' } },
      { entity_type: 'task', entity_id: 'legacy', op: 'upsert', payload: { id: 'legacy', version: 1 } },
    ] }));
    await sync.pushOutbox();
    await sync.pullDelta();
    expect(await account.tasks.get(nextId)).toMatchObject({ isPinned: true, dueAt: '2027-11-30T16:00:00Z' });
    expect(await account.tasks.get('legacy')).toMatchObject({ isPinned: false });
    expect(await account.tasks.count()).toBe(3);
    expect(await account.outbox.count()).toBe(0);
  });
});
