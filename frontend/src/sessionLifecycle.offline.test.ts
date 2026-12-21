import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './lib/apiClient';
import { completeLogout, getLocalTaskCount } from './sessionLifecycle';
import { db, localWorkspaceDb, type DailyOSDB } from './storage/db';
import { LOCAL_USER_ID } from './storage/localWorkspace';
import { mergeLocalWorkspace } from './storage/mergeLocalWorkspace';
import { syncEngine } from './storage/syncEngine';

let owner = '';
let session = { accessToken: 'offline-retention-access', refreshToken: 'offline-retention-refresh', userId: '' };
const time = '2026-12-20T12:00:00.000Z';
const databases = new Set<DailyOSDB>();

function interceptRequests() {
  vi.spyOn(apiClient, 'getSessionId').mockReturnValue('local-retention-session');
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
}

function expectOnlySessionRevocation(fetchSpy: ReturnType<typeof interceptRequests>) {
  expect(fetchSpy).toHaveBeenCalledOnce();
  const [url, init] = fetchSpy.mock.calls[0]!;
  expect(new URL(String(url)).pathname).toBe('/api/v1/auth/sessions/local-retention-session');
  expect(init?.method).toBe('DELETE');
}

async function connect() {
  owner = `offline-retention-test-${crypto.randomUUID()}`;
  session = { accessToken: 'offline-retention-access', refreshToken: 'offline-retention-refresh', userId: owner };
  apiClient.setBaseUrl('https://offline-retention.example.test');
  apiClient.setTokens(session);
  await db.open();
  await localWorkspaceDb.open();
  databases.add(db);
  databases.add(localWorkspaceDb);
}

afterEach(async () => {
  apiClient.setTokens(null);
  apiClient.setBaseUrl('');
  for (const database of databases) {
    database.close();
    await database.delete().catch(() => undefined);
  }
  databases.clear();
  vi.restoreAllMocks();
});

describe('safe return to local-only mode', () => {
  it('copies active local entities before disconnect and never requests server data deletion', async () => {
    await connect();
    const account = db;
    databases.add(account);
    const workspace = apiClient.getWorkspaceKey();
    const task = {
      id: 'retained-task', userId: owner, version: 3, createdAt: time, updatedAt: time, deletedAt: null,
      projectId: null, title: 'Keep me', content: null, priority: 0 as const, status: 'todo' as const, isAllDay: true,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0,
    };
    await db.tasks.put(task);
    await db.tasks.put({ ...task, id: 'deleted-task', title: 'Hidden', deletedAt: time });
    await db.tags.put({ id: 'retained-tag', userId: owner, version: 2, createdAt: time, updatedAt: time, deletedAt: null,
      name: 'Retained tag', colorHex: '#6B8FB8', opacity: 0.68, sortOrder: 0 });
    await db.projects.put({ id: 'retained-project', userId: owner, version: 2, createdAt: time, updatedAt: time, deletedAt: null,
      name: 'Retained project', parentId: null, colorHex: null, icon: null, sortOrder: 0, isFolder: false });
    const fetchSpy = interceptRequests();
    expect(await getLocalTaskCount()).toBe(1);

    await completeLogout({ clearCache: false });

    expect(apiClient.getAccessToken()).toBeUndefined();
    expect(await localWorkspaceDb.tasks.get(task.id)).toMatchObject({ userId: LOCAL_USER_ID, title: 'Keep me', version: 3 });
    expect(await localWorkspaceDb.tasks.get('deleted-task')).toBeUndefined();
    expect(await localWorkspaceDb.tags.get('retained-tag')).toMatchObject({ userId: LOCAL_USER_ID });
    expect(await localWorkspaceDb.projects.get('retained-project')).toMatchObject({ userId: LOCAL_USER_ID });
    expect(localStorage.getItem('folven-day-cache-owner-user-id')).toBe(LOCAL_USER_ID);
    expectOnlySessionRevocation(fetchSpy);
    expect(await mergeLocalWorkspace(localWorkspaceDb, account, owner, workspace)).toBe(false);

    await syncEngine.enqueueMutation({ entityType: 'task', entityId: task.id, op: 'upsert', payload: { title: 'Offline edit' } });
    expect(await mergeLocalWorkspace(localWorkspaceDb, account, owner, workspace)).toBe(true);
    expect(await mergeLocalWorkspace(localWorkspaceDb, account, owner, workspace)).toBe(true);
    expect(await account.tasks.get(task.id)).toMatchObject({ userId: owner, title: 'Offline edit', version: 3 });
    expect(await account.tasks.filter(({ deletedAt }) => deletedAt === null).count()).toBe(1);
    expect(await account.outbox.count()).toBe(1);
  });

  it('clears account and local caches when requested without a server data deletion request', async () => {
    await connect();
    const account = db;
    databases.add(account);
    await db.tasks.put({
      id: 'clear-account-task', userId: owner, version: 1, createdAt: time, updatedAt: time, deletedAt: null,
      projectId: null, title: 'Account cache', content: null, priority: 0, status: 'todo', isAllDay: true,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0,
    });
    await localWorkspaceDb.tasks.put({
      id: 'clear-local-task', userId: LOCAL_USER_ID, version: 0, createdAt: time, updatedAt: time, deletedAt: null,
      projectId: null, title: 'Local cache', content: null, priority: 0, status: 'todo', isAllDay: true,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0,
    });
    const fetchSpy = interceptRequests();

    await completeLogout({ clearCache: true });

    expect(await account.tasks.count()).toBe(0);
    expect(await localWorkspaceDb.tasks.count()).toBe(0);
    expectOnlySessionRevocation(fetchSpy);
  });
});
