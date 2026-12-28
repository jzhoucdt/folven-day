import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './lib/apiClient';
import { completeLogout, getLocalTaskCount, hasRevocationNotice, subscribeRevocationNotice } from './sessionLifecycle';
import { getDb, getPreviousAccountDb, localWorkspaceDb, syncWorkspaceDatabase, type DailyOSDB } from './storage/db';
import { LOCAL_USER_ID } from './storage/localWorkspace';
import { mergeLocalWorkspace } from './storage/mergeLocalWorkspace';
import { getSyncEngine, SyncEngine } from './storage/syncEngine';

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
  const database = getDb();
  await database.open();
  await localWorkspaceDb.open();
  databases.add(database);
  databases.add(localWorkspaceDb);
}

afterEach(async () => {
  getSyncEngine().stop();
  apiClient.setTokens(null);
  apiClient.setBaseUrl('');
  for (const database of databases) {
    database.close();
    await database.delete().catch(() => undefined);
  }
  databases.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('safe return to local-only mode', () => {
  it('copies active local entities before disconnect and never requests server data deletion', async () => {
    await connect();
    const account = getDb();
    databases.add(account);
    const workspace = apiClient.getWorkspaceKey();
    const task = {
      id: 'retained-task', userId: owner, version: 3, createdAt: time, updatedAt: time, deletedAt: null,
      projectId: null, title: 'Keep me', content: null, priority: 0 as const, status: 'todo' as const, isAllDay: true,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0,
    };
    await account.tasks.put(task);
    await account.tasks.put({ ...task, id: 'deleted-task', title: 'Hidden', deletedAt: time });
    await account.tags.put({ id: 'retained-tag', userId: owner, version: 2, createdAt: time, updatedAt: time, deletedAt: null,
      name: 'Retained tag', colorHex: '#6B8FB8', opacity: 0.68, sortOrder: 0 });
    await account.projects.put({ id: 'retained-project', userId: owner, version: 2, createdAt: time, updatedAt: time, deletedAt: null,
      name: 'Retained project', parentId: null, colorHex: null, icon: null, sortOrder: 0, isFolder: false });
    const fetchSpy = interceptRequests();
    expect(await getLocalTaskCount()).toBe(1);

    await completeLogout({ clearCache: false });

    expect(apiClient.getAccessToken()).toBeUndefined();
    expect(await localWorkspaceDb.tasks.get(task.id)).toMatchObject({ userId: LOCAL_USER_ID, title: 'Keep me', version: 3 });
    expect(await localWorkspaceDb.tasks.get('deleted-task')).toBeUndefined();
    expect(await localWorkspaceDb.tags.get('retained-tag')).toMatchObject({ userId: LOCAL_USER_ID });
    expect(await localWorkspaceDb.projects.get('retained-project')).toMatchObject({ userId: LOCAL_USER_ID });
    expect(localStorage.getItem('dailyos-cache-owner-user-id')).toBe(LOCAL_USER_ID);
    expectOnlySessionRevocation(fetchSpy);
    expect(await mergeLocalWorkspace(localWorkspaceDb, account, owner, workspace)).toBe(false);

    await getSyncEngine().enqueueMutation({ entityType: 'task', entityId: task.id, op: 'upsert', payload: { title: 'Offline edit' } });
    expect(await mergeLocalWorkspace(localWorkspaceDb, account, owner, workspace)).toBe(true);
    expect(await mergeLocalWorkspace(localWorkspaceDb, account, owner, workspace)).toBe(true);
    expect(await account.tasks.get(task.id)).toMatchObject({ userId: owner, title: 'Offline edit', version: 3 });
    expect(await account.tasks.filter(({ deletedAt }) => deletedAt === null).count()).toBe(1);
    expect(await account.outbox.count()).toBe(1);
  });

  it('clears account and local caches when requested without a server data deletion request', async () => {
    await connect();
    const account = getDb();
    databases.add(account);
    await account.tasks.put({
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

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly OPEN = 1;
  readyState = FakeWebSocket.OPEN;
  private listeners = new Map<string, ((event: unknown) => void)[]>();

  constructor(public readonly url: string | URL) {
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  send(): void {}
  close(): void { this.readyState = 3; }

  emitClose(code: number, reason = ''): void {
    this.readyState = 3;
    for (const listener of this.listeners.get('close') ?? []) listener({ code, reason });
  }
}

describe('revocation callback wiring and workspace storage switching', () => {
  it('invokes forceSessionRevocation on WebSocket revocation without dynamic imports', async () => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ changes: [], last_seq: 0 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));

    await connect();
    const accountDb = getDb();
    await accountDb.tasks.put({
      id: 'ws-revoked-task', userId: owner, version: 1, createdAt: time, updatedAt: time, deletedAt: null,
      projectId: null, title: 'Should be wiped', content: null, priority: 0, status: 'todo', isAllDay: true,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: 0,
    });

    const engine = getSyncEngine();
    engine.start();
    expect(FakeWebSocket.instances).toHaveLength(1);

    FakeWebSocket.instances[0]?.emitClose(4001, 'revoked');

    await vi.waitFor(() => {
      expect(hasRevocationNotice()).toBe(true);
      expect(apiClient.getAccessToken()).toBeUndefined();
    });
    await vi.waitFor(async () => {
      expect(await accountDb.tasks.count()).toBe(0);
    });
  });

  it('handles WebSocket revocation safely when onSessionRevoked is unset', async () => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ changes: [], last_seq: 0 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));

    await connect();
    const isolatedEngine = new SyncEngine({ db: getDb(), api: apiClient });
    isolatedEngine.start();
    expect(FakeWebSocket.instances).toHaveLength(1);

    expect(() => FakeWebSocket.instances[0]?.emitClose(4401, 'revoked')).not.toThrow();
    isolatedEngine.stop();
  });

  it('switches DailyOSDB and SyncEngine instances across accounts and stops the previous engine cleanly', async () => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ changes: [], last_seq: 0 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));

    await connect();
    const firstDb = getDb();
    const firstEngine = getSyncEngine();
    const stopSpy = vi.spyOn(firstEngine, 'stop');
    firstEngine.start();
    expect(FakeWebSocket.instances).toHaveLength(1);

    const secondOwner = `offline-retention-test-${crypto.randomUUID()}`;
    apiClient.setTokens({
      accessToken: 'second-access',
      refreshToken: 'second-refresh',
      userId: secondOwner,
    });

    const onRevocation = vi.fn();
    const unsubscribe = subscribeRevocationNotice(onRevocation);
    FakeWebSocket.instances[0]?.emitClose(4401, 'revoked');
    unsubscribe();
    expect(onRevocation).not.toHaveBeenCalled();

    const syncedDb = syncWorkspaceDatabase();
    databases.add(syncedDb);
    expect(syncedDb).not.toBe(firstDb);
    expect(getDb()).toBe(syncedDb);
    expect(getPreviousAccountDb()).toBe(firstDb);

    const secondEngine = getSyncEngine();
    expect(stopSpy).toHaveBeenCalledOnce();
    expect(secondEngine).not.toBe(firstEngine);

    await secondEngine.enqueueMutation({
      entityType: 'tag',
      entityId: 'second-account-tag',
      op: 'upsert',
      payload: { userId: secondOwner, name: 'Second workspace tag' },
    });
    expect(await syncedDb.tags.get('second-account-tag')).toMatchObject({ userId: secondOwner, name: 'Second workspace tag' });
    expect(await firstDb.tags.get('second-account-tag')).toBeUndefined();

    apiClient.setTokens(null);
    expect(getDb()).toBe(localWorkspaceDb);
    expect(getPreviousAccountDb()).toBe(syncedDb);
  });
});
