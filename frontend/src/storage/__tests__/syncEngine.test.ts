import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from '../../lib/apiClient';
import type { Tag } from '../../types/domain';
import { DailyOSDB } from '../db';
import { SyncEngine } from '../syncEngine';

const baseUrl = 'https://dailyos.example';
const tagFields = {
  userId: 'user-1',
  name: 'Planning',
  colorHex: '#2DBE60',
  opacity: 0.4,
  sortOrder: 0,
};

function tagRecord(id: string): Tag {
  return {
    id,
    version: 3,
    deletedAt: null,
    createdAt: '2026-11-29T12:00:00Z',
    updatedAt: '2026-11-29T12:00:00Z',
    ...tagFields,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

describe('SyncEngine', () => {
  let db: DailyOSDB;
  let engine: SyncEngine;
  let api: ApiClient;
  const fetcher = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetcher.mockReset();
    db = new DailyOSDB('DailyOSDB-sync-test');
    api = new ApiClient({ baseUrl, fetch: fetcher });
    engine = new SyncEngine({ db, api, debounceMs: 60_000 });
  });

  afterEach(async () => {
    engine.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await db.delete();
  });

  it('awaits an Android mirror with the same mutation ID and wire fields while offline', async () => {
    const mirror = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('Capacitor', {
      getPlatform: () => 'android',
      Plugins: { DailyNotification: { enqueueNativeOutboxFlush: mirror } },
    });
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-1' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'tag-android', op: 'upsert', payload: tagFields,
    });
    expect(mirror).toHaveBeenCalledWith({
      baseUrl: `${baseUrl}/`, accessToken, refreshToken: 'refresh', sessionId: 'session-1',
      mutations: [expect.objectContaining({
        client_mutation_id: clientMutationId, entity_type: 'tag', entity_id: 'tag-android',
        payload: expect.objectContaining({ user_id: 'user-1', color_hex: '#2DBE60' }),
        status: 'pending',
      })],
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('writes the optimistic entity and its pending mutation to IndexedDB', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag',
      entityId: 'tag-1',
      op: 'upsert',
      payload: tagFields,
    });

    expect(await db.tags.get('tag-1')).toMatchObject({ id: 'tag-1', ...tagFields });
    expect(await db.outbox.toArray()).toMatchObject([{
      clientMutationId,
      entityType: 'tag',
      entityId: 'tag-1',
      op: 'upsert',
      payload: tagFields,
      createdAt: expect.any(String),
      status: 'pending',
      retryCount: 0,
    }]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses the existing tag name for a color-only patch and refuses a nameless new tag', async () => {
    await db.tags.put(tagRecord('existing-tag'));
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'existing-tag', op: 'upsert', payload: { colorHex: '#123456' },
    });
    await expect(engine.enqueueMutation({
      entityType: 'tag', entityId: 'new-tag', op: 'upsert', payload: { colorHex: '#123456' },
    })).rejects.toThrow('Tag name is required');

    expect(await db.tags.get('new-tag')).toBeUndefined();
    expect(await db.outbox.toArray()).toMatchObject([{
      clientMutationId, payload: { colorHex: '#123456', name: tagFields.name },
    }]);
  });

  it('discards dirty tags before pushing and clears rejected results without retrying', async () => {
    const dirtyPayloads = [{}, { name: null }, { name: '' }, { name: '  ' }, { name: 7 }];
    for (const [index, payload] of dirtyPayloads.entries()) {
      const entityId = `dirty-tag-${index}`;
      const { name: _name, ...tag } = tagRecord(entityId);
      await db.tags.put({ ...tag, ...payload } as Tag);
      await db.outbox.add({
        clientMutationId: `dirty-mutation-${index}`, entityType: 'tag', entityId, op: 'upsert',
        baseVersion: null, payload: payload as Partial<Tag>, createdAt: tag.createdAt,
        status: 'pending', retryCount: 0,
      });
    }
    const rejectedId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'rejected-tag', op: 'upsert', payload: tagFields,
    });
    const acceptedId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'accepted-tag', op: 'upsert', payload: tagFields,
    });
    fetcher.mockResolvedValueOnce(Response.json({ results: [
      { client_mutation_id: rejectedId, status: 'rejected', error: 'Tag name is required' },
      { client_mutation_id: acceptedId, status: 'applied', version: 1 },
    ] }));

    await engine.pushOutbox();
    await engine.pushOutbox();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
      mutations: [{ client_mutation_id: rejectedId }, { client_mutation_id: acceptedId }],
    });
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.bulkGet(dirtyPayloads.map((_payload, index) => `dirty-tag-${index}`)))
      .toEqual(dirtyPayloads.map(() => undefined));
    expect(await db.tags.get('accepted-tag')).toMatchObject({ version: 1 });
  });

  it('cleans dirty local tags on startup while offline', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const dirtyTag = { ...tagRecord('dirty-tag'), name: '' };
      await db.tags.put(dirtyTag);
      await db.outbox.add({
        clientMutationId: 'dirty-mutation', entityType: 'tag', entityId: dirtyTag.id, op: 'upsert',
        baseVersion: null, payload: { name: '' }, createdAt: dirtyTag.createdAt,
        status: 'pending', retryCount: 0,
      });
      const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'offline' }))}.signature`;
      api.setTokens({ accessToken, refreshToken: 'refresh' });

      engine.start();

      await vi.waitFor(async () => {
        expect(await db.tags.get(dirtyTag.id)).toBeUndefined();
        expect(await db.outbox.count()).toBe(0);
      });
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });

  it('preserves a local focus session and its conflict when another device already started one', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'focusSession', entityId: 'focus-loser', op: 'upsert',
      payload: { userId: 'user-1', status: 'running', mode: 'stopwatch' },
    });
    await engine.enqueueMutation({
      entityType: 'focusSession', entityId: 'focus-loser', op: 'upsert', payload: { status: 'paused' },
    });
    fetcher.mockResolvedValueOnce(Response.json({ results: [{
      client_mutation_id: clientMutationId, status: 'conflict', reason: 'focus_already_active',
    }] }));
    await engine.pushOutbox();
    expect(await db.focusSessions.get('focus-loser')).toMatchObject({ status: 'paused', version: 0 });
    expect(await db.outbox.toArray()).toMatchObject([{ status: 'conflict' }, { status: 'pending' }]);
  });

  it('preserves conflicting local edits and acknowledges independent mutations in the same batch', async () => {
    await db.tags.put(tagRecord('tag-1'));
    const conflictingId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'tag-1', op: 'upsert', payload: { name: 'Local edit' },
    });
    const acknowledgedId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'tag-2', op: 'upsert', payload: tagFields,
    });
    const remoteChange = {
      entityType: 'tag', entityId: 'tag-1', op: 'upsert',
      payload: { ...tagRecord('tag-1'), version: 4, name: 'Remote edit' },
    };
    fetcher.mockResolvedValueOnce(Response.json({
      results: [
        { clientMutationId: conflictingId, status: 'conflict', version: 4, change: remoteChange },
        { clientMutationId: acknowledgedId, status: 'applied', version: 1 },
      ],
    }));

    await engine.pushOutbox();

    expect(await db.tags.get('tag-1')).toMatchObject({ name: 'Local edit' });
    expect(await db.tags.get('tag-2')).toMatchObject({ version: 1 });
    expect(await db.outbox.toArray()).toMatchObject([
      { clientMutationId: conflictingId, status: 'conflict', conflictVersion: 4, remoteChange },
    ]);
  });

  it('preserves existing conflicts and failed outbox entries across startup and sync cycles', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 82 });
    await db.tags.put(tagRecord('tag-legacy'));
    await db.outbox.add({
      clientMutationId: 'legacy-conflict', entityType: 'tag', entityId: 'tag-legacy', op: 'upsert',
      baseVersion: 2, payload: { name: 'stale local name' }, createdAt: new Date().toISOString(),
      status: 'conflict', retryCount: 0,
    });
    await db.outbox.add({
      clientMutationId: 'legacy-failed', entityType: 'tag', entityId: 'tag-legacy', op: 'upsert',
      baseVersion: 2, payload: { name: 'another local name' }, createdAt: new Date().toISOString(),
      status: 'failed', retryCount: 2,
    });
    fetcher.mockResolvedValueOnce(Response.json({ lastSeq: 9, changes: [{
      entityType: 'tag', entityId: 'tag-legacy', op: 'upsert',
      payload: { ...tagRecord('tag-legacy'), version: 4, name: 'server name' },
    }] }));

    await engine.pushOutbox();

    expect(fetcher).not.toHaveBeenCalled();
    expect(await db.outbox.toArray()).toMatchObject([
      { clientMutationId: 'legacy-conflict', status: 'conflict' },
      { clientMutationId: 'legacy-failed', status: 'failed' },
    ]);
    expect(await db.tags.get('tag-legacy')).toMatchObject({ name: 'Planning' });
  });

  it('snapshots local data before reconciliation and protects all unresolved and version-zero rows', async () => {
    const { getLatestLocalSafetyBackup } = await import('../safetyBackup');
    for (const status of ['pending', 'conflict', 'failed'] as const) {
      const entityId = `protected-${status}`;
      await db.tags.put({ ...tagRecord(entityId), version: status === 'pending' ? 0 : 2, name: `local ${status}` });
      await db.outbox.add({
        clientMutationId: `mutation-${status}`, entityType: 'tag', entityId, op: 'upsert', baseVersion: 2,
        payload: { name: `local ${status}` }, createdAt: new Date().toISOString(), status, retryCount: 0,
      });
    }
    await db.tags.put({ ...tagRecord('version-zero-only'), version: 0, name: 'local only' });
    await db.tags.put(tagRecord('stale-server-row'));
    fetcher.mockResolvedValueOnce(Response.json({ latest_seq: 17, entities: { tags: [
      { ...tagRecord('protected-pending'), version: 5, name: 'server pending' },
      { ...tagRecord('protected-conflict'), version: 6, name: 'server conflict' },
      { ...tagRecord('protected-failed'), version: 7, name: 'server failed' },
      tagRecord('server-row'),
    ] } }));

    await engine.refreshSnapshot();

    expect(await db.tags.get('stale-server-row')).toBeUndefined();
    expect(await db.tags.get('version-zero-only')).toMatchObject({ name: 'local only', version: 0 });
    expect(await db.tags.get('protected-pending')).toMatchObject({ name: 'local pending', version: 0 });
    expect(await db.tags.get('protected-conflict')).toMatchObject({ name: 'local conflict', version: 2 });
    expect(await db.tags.get('protected-failed')).toMatchObject({ name: 'local failed', version: 2 });
    expect(await db.tags.get('server-row')).toMatchObject({ name: 'Planning' });
    expect(await db.outbox.toArray()).toMatchObject([
      { status: 'pending', remoteChange: { payload: { version: 5 } } },
      { status: 'conflict', remoteChange: { payload: { version: 6 } } },
      { status: 'failed', remoteChange: { payload: { version: 7 } } },
    ]);
    const backup = await getLatestLocalSafetyBackup();
    expect(backup).toMatchObject({
      reason: 'pre-snapshot-reconcile', entityCounts: { tag: 5 }, outbox: expect.any(Array),
      entities: { tag: expect.arrayContaining([expect.objectContaining({ id: 'protected-pending', name: 'local pending' })]) },
    });
    await db.close();
    await db.delete();
    expect(await getLatestLocalSafetyBackup()).toMatchObject({ id: backup?.id, reason: 'pre-snapshot-reconcile' });
    await db.open();
  });

  it('stores a version-mismatch server entity on a conflict without replacing local edits', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'tag-conflict', op: 'upsert', payload: { ...tagFields, name: 'local edit' },
    });
    const remote = { ...tagRecord('tag-conflict'), version: 8, name: 'server state' };
    fetcher.mockResolvedValueOnce(Response.json({ results: [{
      client_mutation_id: clientMutationId, status: 'conflict', reason: 'version_mismatch', version: 8, entity: remote,
    }] }));

    await engine.pushOutbox();

    expect(await db.tags.get('tag-conflict')).toMatchObject({ name: 'local edit', version: 0 });
    expect(await db.outbox.where('clientMutationId').equals(clientMutationId).first()).toMatchObject({
      status: 'conflict', conflictVersion: 8, remoteChange: { entityId: 'tag-conflict', payload: remote },
    });
  });

  it('converges a merged tag UUID and rewrites task references from the server entity', async () => {
    const oldTagId = 'tag-local-duplicate';
    const canonicalTag = { ...tagRecord('tag-canonical'), version: 5, colorHex: '#123456' };
    await db.tasks.put({
      id: 'task-1', version: 2, deletedAt: null, createdAt: '2026-11-29T12:00:00Z',
      updatedAt: '2026-11-29T12:00:00Z', userId: 'user-1', projectId: null,
      title: 'Use tag', content: null, priority: 0, status: 'todo', isAllDay: false,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null,
      rrule: null, tagIds: [oldTagId, 'tag-other', oldTagId], reminderOffsets: [], sortOrder: 0,
    });
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: oldTagId, op: 'upsert', payload: tagFields,
    });
    fetcher.mockResolvedValueOnce(Response.json({ results: [{
      clientMutationId, status: 'applied', version: canonicalTag.version, entity: canonicalTag,
      canonicalEntityId: canonicalTag.id,
    }] }));

    await engine.pushOutbox();

    expect(await db.tags.get(oldTagId)).toBeUndefined();
    expect(await db.tags.get(canonicalTag.id)).toEqual(canonicalTag);
    expect((await db.tasks.get('task-1'))?.tagIds).toEqual([canonicalTag.id, 'tag-other']);
  });

  it('replays the same mutation ID after a lost response and clears a duplicate acknowledgment', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag',
      entityId: 'tag-1',
      op: 'upsert',
      payload: tagFields,
    });
    fetcher
      .mockRejectedValueOnce(new TypeError('Connection lost after send'))
      .mockResolvedValueOnce(Response.json({
        results: [{ clientMutationId, status: 'duplicate', version: 7 }],
        lastSeq: 900,
      }));

    await expect(engine.pushOutbox()).rejects.toThrow('Connection lost after send');
    expect(await db.outbox.count()).toBe(1);
    await engine.pushOutbox();

    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [input, init] of fetcher.mock.calls) {
      expect(String(input)).toBe(`${baseUrl}/api/v1/sync/push`);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toMatchObject({
        mutations: [{ client_mutation_id: clientMutationId, entity_type: 'tag', entity_id: 'tag-1', op: 'upsert' }],
      });
    }
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-1')).toMatchObject({ version: 7 });
    expect((await db.syncMeta.get('sync'))?.lastSeq ?? 0).toBe(0);
  });

  it('persists the server cursor, including after an empty delta', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 12 });
    const tag = tagRecord('tag-1');
    fetcher
      .mockResolvedValueOnce(Response.json({
        lastSeq: 34,
        changes: [{ entityType: 'tag', entityId: tag.id, op: 'upsert', payload: tag }],
      }))
      .mockResolvedValueOnce(Response.json({ lastSeq: 56, changes: [] }));

    await engine.pullDelta();
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 34 });
    expect(await db.tags.get(tag.id)).toEqual(tag);
    await engine.pullDelta();
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 56 });

    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/pull?since_seq=12`,
      `${baseUrl}/api/v1/sync/pull?since_seq=34`,
    ]);
  });

  it('bootstraps from /api/v1/sync/snapshot when lastSeq is 0 without calling /api/v1/sync/pull?since_seq=0', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'pending-local-tag', op: 'upsert', payload: tagFields,
    });
    const remoteTag = tagRecord('remote-tag');
    fetcher.mockResolvedValueOnce(Response.json({
      latest_seq: 42,
      entities: { tags: [remoteTag] },
    }));

    await engine.pullDelta();

    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/snapshot`,
    ]);
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 42 });
    expect(await db.tags.get('remote-tag')).toEqual(remoteTag);
    expect(await db.tags.get('pending-local-tag')).toMatchObject({ id: 'pending-local-tag', ...tagFields, version: 0 });
    expect(await db.outbox.where('clientMutationId').equals(clientMutationId).first()).toMatchObject({ status: 'pending' });
    expect(engine.hasCompletedInitialSync()).toBe(true);
  });

  it('reports the first remote sync only after all pages are committed', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    const firstSyncFinished = vi.fn();
    const unsubscribe = engine.subscribeInitialSync(firstSyncFinished);
    const lastPageStarted = deferred<void>();
    const lastPage = deferred<Response>();
    fetcher
      .mockResolvedValueOnce(Response.json({ lastSeq: 2, hasMore: true, changes: [] }))
      .mockImplementationOnce(() => {
        lastPageStarted.resolve();
        return lastPage.promise;
      });

    const firstSync = engine.pullDelta();
    await lastPageStarted.promise;
    expect(engine.hasCompletedInitialSync()).toBe(false);
    expect(firstSyncFinished).not.toHaveBeenCalled();
    const tag = tagRecord('final-page');
    lastPage.resolve(Response.json({ lastSeq: 3, changes: [{ entityType: 'tag', entityId: tag.id, op: 'upsert', payload: tag }] }));
    await firstSync;
    expect(await db.tags.get(tag.id)).toEqual(tag);
    expect(engine.hasCompletedInitialSync()).toBe(true);
    expect(firstSyncFinished).toHaveBeenCalledOnce();

    fetcher.mockResolvedValueOnce(Response.json({ lastSeq: 3, changes: [] }));
    await engine.pullDelta();
    expect(firstSyncFinished).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it('resumes from the saved cursor and pulls after a failed initial push without navigator', async () => {
    vi.stubGlobal('navigator', undefined);
    await db.syncMeta.put({ id: 'sync', lastSeq: 82 });
    const clientMutationId = 'login-mutation';
    await db.tags.put({ ...tagRecord('tag-login'), version: 0 });
    await db.outbox.add({
      clientMutationId, entityType: 'tag', entityId: 'tag-login', op: 'upsert', baseVersion: null,
      payload: tagFields, createdAt: new Date().toISOString(), status: 'pending', retryCount: 0,
    });
    engine = new SyncEngine({ db, api, debounceMs: 0 });
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-login' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    const pullStarted = deferred<void>();
    const pullResponse = deferred<Response>();
    fetcher
      .mockResolvedValueOnce(Response.json({ detail: 'temporarily unavailable' }, { status: 503 }))
      .mockImplementationOnce(async () => {
        pullStarted.resolve();
        return pullResponse.promise;
      });

    engine.start();
    await pullStarted.promise;
    expect(fetcher).toHaveBeenCalledTimes(2);
    pullResponse.resolve(Response.json({ lastSeq: 89, changes: [] }));
    await vi.waitFor(async () => expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 89 }));
    engine.stop();

    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/push`,
      `${baseUrl}/api/v1/sync/pull?since_seq=82`,
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
      mutations: [{ client_mutation_id: clientMutationId }],
    });
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 89 });
  });

  it('clears periodic and lifecycle sync work when stopped', () => {
    const setInterval = vi.spyOn(globalThis, 'setInterval');
    const clearInterval = vi.spyOn(globalThis, 'clearInterval');
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-cleanup' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    engine.start();
    const periodicTimer = setInterval.mock.results[0]?.value;
    expect(setInterval).toHaveBeenCalledWith(expect.any(Function), 30_000);

    engine.stop();

    expect(clearInterval).toHaveBeenCalledWith(periodicTimer);
    setInterval.mockRestore();
    clearInterval.mockRestore();
  });

  it('reconnects the WebSocket when managed cloud publishes a canonical origin', () => {
    const socketUrls: string[] = [];
    class FakeWebSocket {
      static OPEN = 1;
      readyState = 0;
      constructor(url: URL) { socketUrls.push(String(url)); }
      addEventListener(): void { /* Events are not needed for the reconnect assertion. */ }
      close(): void { /* Closing the old socket is synchronous in the browser. */ }
      send(): void { /* No heartbeat is emitted in this test. */ }
    }
    vi.stubGlobal('WebSocket', FakeWebSocket);
    api = new ApiClient({ baseUrl: 'https://day.folven.cn', fetch: fetcher });
    api.setTokens({
      accessToken: `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'canonical-migration' }))}.signature`,
      refreshToken: 'refresh',
    });
    engine = new SyncEngine({ db, api, debounceMs: 60_000 });

    engine.start();
    expect(api.applyCanonicalOrigin('https://cloud.folven.cn')).toBe(true);

    expect(socketUrls.map((value) => new URL(value).origin)).toEqual([
      'wss://day.folven.cn', 'wss://cloud.folven.cn',
    ]);
    engine.stop();
  });

  it('pauses cloud work on a restriction while preserving local mutations and resumes on retry', async () => {
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'restriction-test' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    const restrictionChanges: unknown[] = [];
    const unsubscribe = engine.subscribeRestriction((restriction) => restrictionChanges.push(restriction));
    engine.start();
    await engine.enqueueMutation({ entityType: 'tag', entityId: 'restricted-tag', op: 'upsert', payload: tagFields });
    engine.reportHttpRestriction(new ApiError(402, { code: 'PAYMENT_REQUIRED', detail: 'Cloud plan required' }));

    expect(engine.getRestriction()).toMatchObject({
      source: 'http', status: 402, code: 'PAYMENT_REQUIRED', detail: 'Cloud plan required',
    });
    expect(await db.tags.get('restricted-tag')).toMatchObject({ id: 'restricted-tag', ...tagFields });
    expect(await db.outbox.count()).toBe(1);
    await Promise.resolve();
    expect(fetcher).not.toHaveBeenCalled();

    engine.retryAfterRestriction();
    expect(engine.getRestriction()).toBeNull();
    expect(restrictionChanges.at(-1)).toBeNull();
    unsubscribe();
  });

  it.each([
    [402, { code: 'PAYMENT_REQUIRED', detail: 'Plan required', action_url: 'https://billing.dailyos.example/upgrade', action_label: 'Upgrade' }],
    [403, { detail: { code: 'ENTITLEMENT_DISABLED', message: 'Cloud sync disabled' } }],
    [426, { detail: { error_code: 'CLIENT_UPGRADE_REQUIRED', detail: 'Upgrade the client' } }],
  ])('pauses background sync and preserves local data after HTTP %s', async (status, body) => {
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: `restriction-${status}` }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    await db.tags.put(tagRecord(`preserved-${status}`));
    engine = new SyncEngine({ db, api, debounceMs: 0 });
    fetcher
      .mockResolvedValueOnce(Response.json(body, { status }))
      .mockResolvedValueOnce(Response.json({ lastSeq: 1, changes: [] }));

    engine.start();
    await vi.waitFor(() => expect(engine.getRestriction()).not.toBeNull());

    expect(engine.getRestriction()).toMatchObject({ source: 'http', status });
    expect(await db.tags.get(`preserved-${status}`)).toEqual(tagRecord(`preserved-${status}`));
    expect(fetcher).toHaveBeenCalledTimes(1);
    engine.retryAfterRestriction();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(await db.tags.get(`preserved-${status}`)).toEqual(tagRecord(`preserved-${status}`));
    expect(engine.getRestriction()).toBeNull();
  });

  it('honors Retry-After before scheduling another sync request', async () => {
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'rate-limit-test' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    engine = new SyncEngine({ db, api, debounceMs: 0 });
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    fetcher
      .mockResolvedValueOnce(Response.json({ detail: 'Slow down' }, { status: 429, headers: { 'retry-after': '10' } }))
      .mockResolvedValueOnce(Response.json({ lastSeq: 0, changes: [] }));

    engine.start();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(setTimeoutSpy.mock.calls.some(([, delay]) => delay === 10_000)).toBe(true);
    expect(engine.getRestriction()).toBeNull();
    setTimeoutSpy.mockRestore();
  });

  it('decodes the production snake-case sync response and cursor', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    const tag = tagRecord('snake-tag');
    fetcher.mockResolvedValueOnce(Response.json({
      latest_seq: 9,
      has_more: false,
      changes: [{
        seq: 9,
        entity_type: 'tag',
        entity_id: tag.id,
        op: 'upsert',
        payload: {
          id: tag.id, version: tag.version, user_id: tag.userId, name: tag.name,
          color_hex: tag.colorHex, opacity: tag.opacity, sort_order: tag.sortOrder,
          created_at: tag.createdAt, updated_at: tag.updatedAt, deleted_at: tag.deletedAt,
        },
      }],
    }));

    await engine.pullDelta();

    expect(await db.tags.get(tag.id)).toEqual(tag);
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 9 });
  });

  it('falls back to a full snapshot and preserves queued changes on resync_required', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 100 });
    await db.tags.put(tagRecord('stale-tag'));
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'offline-tag', op: 'upsert', payload: tagFields,
    });
    const tag = tagRecord('current-tag');
    fetcher
      .mockResolvedValueOnce(Response.json({ detail: { code: 'resync_required' } }, { status: 410 }))
      .mockResolvedValueOnce(Response.json({
        latest_seq: 14,
        entities: { tags: [tag] },
      }));

    await engine.pullDelta();

    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 14 });
    expect(await db.tags.get('stale-tag')).toBeUndefined();
    expect(await db.tags.get('current-tag')).toEqual(tag);
    expect(await db.tags.get('offline-tag')).toMatchObject(tagFields);
    expect(await db.outbox.where('clientMutationId').equals(clientMutationId).first()).toMatchObject({ status: 'pending' });
    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/pull?since_seq=100`,
      `${baseUrl}/api/v1/sync/snapshot`,
    ]);
  });

  it('batches pull commits with one bulkGet and one bulkPut per touched table and narrows the rw transaction', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    const tags = Array.from({ length: 5 }, (_unused, index) => ({
      ...tagRecord(`batch-tag-${index}`),
      name: `Tag ${index}`,
      version: index + 1,
    }));
    const tagGetSpy = vi.spyOn(db.tags, 'get');
    const tagPutSpy = vi.spyOn(db.tags, 'put');
    const tagBulkGetSpy = vi.spyOn(db.tags, 'bulkGet');
    const tagBulkPutSpy = vi.spyOn(db.tags, 'bulkPut');
    const taskBulkGetSpy = vi.spyOn(db.tasks, 'bulkGet');
    const taskBulkPutSpy = vi.spyOn(db.tasks, 'bulkPut');
    const transactionSpy = vi.spyOn(db, 'transaction');

    fetcher.mockResolvedValueOnce(Response.json({
      lastSeq: 25,
      changes: tags.map((tag) => ({ entityType: 'tag', entityId: tag.id, op: 'upsert', payload: tag })),
    }));

    await engine.pullDelta();

    expect(tagGetSpy).not.toHaveBeenCalled();
    expect(tagPutSpy).not.toHaveBeenCalled();
    expect(tagBulkGetSpy).toHaveBeenCalledTimes(1);
    expect(tagBulkGetSpy).toHaveBeenCalledWith(tags.map((tag) => tag.id));
    expect(tagBulkPutSpy).toHaveBeenCalledTimes(1);
    expect(tagBulkPutSpy).toHaveBeenCalledWith(tags);
    expect(taskBulkGetSpy).not.toHaveBeenCalled();
    expect(taskBulkPutSpy).not.toHaveBeenCalled();
    expect(transactionSpy).toHaveBeenCalledWith('rw', [db.syncMeta, db.outbox, db.tags], expect.any(Function));
    expect(await db.tags.bulkGet(tags.map((tag) => tag.id))).toEqual(tags);
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 25 });
  });

  it('commits 410 resync_required snapshots via bulkGet and bulkPut with all entity tables locked', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 50 });
    const snapshotTags = [tagRecord('snap-1'), tagRecord('snap-2')];
    const tagGetSpy = vi.spyOn(db.tags, 'get');
    const tagPutSpy = vi.spyOn(db.tags, 'put');
    const tagBulkGetSpy = vi.spyOn(db.tags, 'bulkGet');
    const tagBulkPutSpy = vi.spyOn(db.tags, 'bulkPut');
    const transactionSpy = vi.spyOn(db, 'transaction');

    fetcher
      .mockResolvedValueOnce(Response.json({ detail: { code: 'resync_required' } }, { status: 410 }))
      .mockResolvedValueOnce(Response.json({ latest_seq: 90, entities: { tags: snapshotTags } }));

    await engine.pullDelta();

    expect(tagGetSpy).not.toHaveBeenCalled();
    expect(tagPutSpy).not.toHaveBeenCalled();
    expect(tagBulkGetSpy).toHaveBeenCalledTimes(1);
    expect(tagBulkPutSpy).toHaveBeenCalledTimes(1);
    expect(transactionSpy).toHaveBeenCalledWith(
      'rw',
      [db.syncMeta, db.outbox, ...Object.values(db.entityTables)],
      expect.any(Function),
    );
    expect(await db.tags.bulkGet(['snap-1', 'snap-2'])).toEqual(snapshotTags);
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 90 });
  });

  it('coalesces multiple changes for the same entity in sequence order while preserving version and outbox guards', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    await db.tags.put({ ...tagRecord('tag-local-zero'), version: 0, name: 'Local Only' });
    await db.tags.put({ ...tagRecord('tag-newer-local'), version: 10, name: 'Newer Local' });
    await db.tags.put({ ...tagRecord('tag-protected'), version: 2, name: 'Protected Local' });
    await db.outbox.add({
      clientMutationId: 'protected-mutation',
      entityType: 'tag',
      entityId: 'tag-protected',
      op: 'upsert',
      baseVersion: 2,
      payload: { name: 'Protected Local' },
      createdAt: '2026-11-29T12:00:00Z',
      status: 'pending',
      retryCount: 0,
    });

    const deletedAt = '2026-11-30T08:00:00Z';
    const protectedV6 = {
      entityType: 'tag' as const,
      entityId: 'tag-protected',
      op: 'upsert' as const,
      payload: { ...tagRecord('tag-protected'), version: 6, name: 'Remote v6' },
    };
    fetcher.mockResolvedValueOnce(Response.json({
      lastSeq: 40,
      changes: [
        // Two upserts with increasing versions -> v4 wins.
        { entityType: 'tag', entityId: 'tag-multi-upsert', op: 'upsert', payload: { ...tagRecord('tag-multi-upsert'), version: 2, name: 'First' } },
        { entityType: 'tag', entityId: 'tag-multi-upsert', op: 'upsert', payload: { ...tagRecord('tag-multi-upsert'), version: 4, name: 'Second' } },
        // Upsert followed by delete for a new entity -> tombstone with fields from upsert.
        { entityType: 'tag', entityId: 'tag-upsert-delete', op: 'upsert', payload: { ...tagRecord('tag-upsert-delete'), version: 2, name: 'Created Then Deleted' } },
        { entityType: 'tag', entityId: 'tag-upsert-delete', op: 'delete', version: 3, deletedAt },
        // Higher version followed by stale older version -> higher version preserved.
        { entityType: 'tag', entityId: 'tag-out-of-order', op: 'upsert', payload: { ...tagRecord('tag-out-of-order'), version: 5, name: 'Newer' } },
        { entityType: 'tag', entityId: 'tag-out-of-order', op: 'upsert', payload: { ...tagRecord('tag-out-of-order'), version: 3, name: 'Stale' } },
        // Delete for missing entity -> ignored.
        { entityType: 'tag', entityId: 'tag-missing', op: 'delete', version: 2, deletedAt },
        // Local version 0 -> protected from remote upsert and delete.
        { entityType: 'tag', entityId: 'tag-local-zero', op: 'upsert', payload: { ...tagRecord('tag-local-zero'), version: 5, name: 'Remote Override' } },
        { entityType: 'tag', entityId: 'tag-local-zero', op: 'delete', version: 6, deletedAt },
        // Existing higher local version -> protected from older remote upsert.
        { entityType: 'tag', entityId: 'tag-newer-local', op: 'upsert', payload: { ...tagRecord('tag-newer-local'), version: 6, name: 'Older Remote' } },
        // Protected outbox entity with two remote changes -> local untouched, latest remoteChange recorded.
        { entityType: 'tag', entityId: 'tag-protected', op: 'upsert', payload: { ...tagRecord('tag-protected'), version: 4, name: 'Remote v4' } },
        protectedV6,
      ],
    }));

    const tagBulkGetSpy = vi.spyOn(db.tags, 'bulkGet');
    const tagBulkPutSpy = vi.spyOn(db.tags, 'bulkPut');

    await engine.pullDelta();

    expect(tagBulkGetSpy).toHaveBeenCalledTimes(1);
    expect(tagBulkPutSpy).toHaveBeenCalledTimes(1);
    expect(await db.tags.get('tag-multi-upsert')).toMatchObject({ version: 4, name: 'Second', deletedAt: null });
    expect(await db.tags.get('tag-upsert-delete')).toMatchObject({ version: 3, name: 'Created Then Deleted', deletedAt });
    expect(await db.tags.get('tag-out-of-order')).toMatchObject({ version: 5, name: 'Newer' });
    expect(await db.tags.get('tag-missing')).toBeUndefined();
    expect(await db.tags.get('tag-local-zero')).toMatchObject({ version: 0, name: 'Local Only', deletedAt: null });
    expect(await db.tags.get('tag-newer-local')).toMatchObject({ version: 10, name: 'Newer Local' });
    expect(await db.tags.get('tag-protected')).toMatchObject({ version: 2, name: 'Protected Local' });
    expect(await db.outbox.where('clientMutationId').equals('protected-mutation').first()).toMatchObject({
      remoteChange: protectedV6,
    });
  });

  it('restores a soft-deleted entity locally and pushes restore: true after an in-flight delete', async () => {
    await db.tags.put(tagRecord('tag-restore'));
    api.setTokens({ accessToken: 'token', refreshToken: 'refresh' });

    const deleteId = await engine.enqueueMutation({
      entityType: 'tag',
      entityId: 'tag-restore',
      op: 'delete',
    });
    expect((await db.tags.get('tag-restore'))?.deletedAt).toBeTruthy();

    const restoreId = await engine.enqueueMutation({
      entityType: 'tag',
      entityId: 'tag-restore',
      op: 'upsert',
      payload: { ...tagFields, restore: true },
    });

    const localAfterRestore = await db.tags.get('tag-restore');
    expect(localAfterRestore?.deletedAt).toBeNull();
    expect('restore' in (localAfterRestore ?? {})).toBe(false);

    const pushedBodies: Array<{ mutations: Array<Record<string, unknown>> }> = [];
    fetcher.mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { mutations: Array<Record<string, unknown>> };
      pushedBodies.push(body);
      const mutation = body.mutations[0]!;
      if (mutation.client_mutation_id === deleteId) {
        return Response.json({
          results: [{
            client_mutation_id: deleteId,
            status: 'applied',
            version: 4,
            change: {
              entity_type: 'tag',
              entity_id: 'tag-restore',
              op: 'delete',
              version: 4,
              deleted_at: '2026-12-01T10:00:00Z',
            },
          }],
        });
      }
      return Response.json({
        results: [{
          client_mutation_id: restoreId,
          status: 'applied',
          version: 5,
          entity: {
            id: 'tag-restore',
            user_id: 'user-1',
            name: 'Planning',
            color_hex: '#2DBE60',
            opacity: 0.4,
            sort_order: 0,
            version: 5,
            created_at: '2026-11-29T12:00:00Z',
            updated_at: '2026-12-01T10:00:05Z',
            deleted_at: null,
          },
        }],
      });
    });

    await engine.pushOutbox();

    expect(pushedBodies).toHaveLength(2);
    expect(pushedBodies[0]?.mutations[0]).toMatchObject({
      client_mutation_id: deleteId,
      op: 'delete',
      base_version: 3,
    });
    expect(pushedBodies[1]?.mutations[0]).toMatchObject({
      client_mutation_id: restoreId,
      op: 'upsert',
      base_version: 4,
      payload: expect.objectContaining({ restore: true }),
    });
    expect(await db.tags.get('tag-restore')).toMatchObject({
      id: 'tag-restore',
      version: 5,
      deletedAt: null,
    });
    expect(await db.outbox.toArray()).toHaveLength(0);
  });

  it('tracks SyncHealth across HTTP errors, backoff retries, socket disconnects, and recovery', async () => {
    class FakeSocket {
      static readonly OPEN = 1;
      static instances: FakeSocket[] = [];
      readyState = FakeSocket.OPEN;
      listeners = new Map<string, Set<(event: unknown) => void>>();
      sent: string[] = [];
      closed = false;
      constructor() { FakeSocket.instances.push(this); }
      addEventListener(type: string, listener: (event: unknown) => void) {
        const set = this.listeners.get(type) ?? new Set();
        set.add(listener);
        this.listeners.set(type, set);
      }
      send(data: string) { this.sent.push(data); }
      close() { this.closed = true; }
      emit(type: string, event: unknown = {}) {
        for (const listener of this.listeners.get(type) ?? []) listener(event);
      }
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'health-sid' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    engine = new SyncEngine({ db, api, debounceMs: 10 });

    const snapshots: ReturnType<SyncEngine['getSyncHealth']>[] = [];
    const unsubscribe = engine.subscribeSyncHealth(() => {
      snapshots.push(engine.getSyncHealth());
    });

    // Outage returns 503 -> error + retry backoff recorded.
    fetcher.mockImplementation(async () => Response.json({ detail: 'Service unavailable' }, { status: 503 }));
    engine.start();

    await vi.waitFor(() => {
      expect(engine.getSyncHealth()).toMatchObject({
        lastError: expect.any(String),
        lastErrorAt: expect.any(String),
        retryCount: 1,
        retryAt: expect.any(Number),
        lastSyncedAt: null,
      });
    });

    // Silent socket drops after 25s ping + 10s pong timeout -> socketConnected becomes false.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const socket = FakeSocket.instances[0]!;
    socket.emit('open');
    expect(engine.getSyncHealth()).toMatchObject({ socketConnected: true, socketState: 'connected' });

    await vi.advanceTimersByTimeAsync(25_000);
    expect(socket.sent).toEqual(['ping']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(socket.closed).toBe(true);
    expect(engine.getSyncHealth()).toMatchObject({
      socketConnected: false,
      socketState: 'reconnecting',
    });

    // Manual recovery clears error & retry backoff and records lastSyncedAt.
    vi.useRealTimers();
    fetcher.mockImplementation(async () => Response.json({ lastSeq: 2, changes: [] }));
    await engine.pullDelta();
    await vi.waitFor(() => {
      expect(engine.getSyncHealth()).toMatchObject({
        syncing: false,
        lastError: null,
        lastErrorAt: null,
        retryAt: null,
        retryCount: 0,
        lastSyncedAt: expect.any(String),
      });
    });
    expect(snapshots.length).toBeGreaterThanOrEqual(3);
    unsubscribe();
  });

  it('activates offline recurring task generation when a half-open socket times out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    class SilentSocket {
      static readonly OPEN = 1;
      static instances: SilentSocket[] = [];
      readyState = SilentSocket.OPEN;
      listeners = new Map<string, Set<(event: unknown) => void>>();
      constructor() { SilentSocket.instances.push(this); }
      addEventListener(type: string, listener: (event: unknown) => void) {
        const set = this.listeners.get(type) ?? new Set();
        set.add(listener);
        this.listeners.set(type, set);
      }
      send() { /* silent drop: no pong */ }
      close() { /* closed on timeout */ }
      emit(type: string, event: unknown = {}) {
        for (const listener of this.listeners.get(type) ?? []) listener(event);
      }
    }
    vi.stubGlobal('WebSocket', SilentSocket);
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'recur-sid' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    fetcher.mockResolvedValue(Response.json({ lastSeq: 0, changes: [] }));

    const taskId = '123e4567-e89b-42d3-a456-426614174010';
    await db.tasks.put({
      id: taskId,
      userId: 'user-1',
      version: 1,
      deletedAt: null,
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
      title: 'Daily standup',
      projectId: null,
      content: null,
      priority: 0,
      status: 'todo',
      isAllDay: true,
      startAt: null,
      endAt: null,
      dueAt: '2026-12-01T00:00:00Z',
      completedAt: null,
      timezone: 'UTC',
      rrule: { freq: 'daily', interval: 1 },
      tagIds: [],
      reminderOffsets: [],
      sortOrder: 0,
    });

    engine.start();
    SilentSocket.instances[0]!.emit('open');
    expect(engine.getSyncHealth().socketConnected).toBe(true);

    // Advance past 25s ping + 10s pong timeout so socketConnected flips false.
    await vi.advanceTimersByTimeAsync(35_000);
    expect(engine.getSyncHealth().socketConnected).toBe(false);

    await engine.enqueueMutation({
      entityType: 'task',
      entityId: taskId,
      op: 'upsert',
      payload: { status: 'completed', completedAt: '2026-12-01T09:00:00Z' },
    });

    const tasks = await db.tasks.toArray();
    expect(tasks.length).toBe(2);
    expect(tasks.some((task) => task.id !== taskId && task.status === 'todo')).toBe(true);
  });

  it('records conflictReason for version_mismatch, deleted, missing, and terminal not_found results', async () => {
    await db.tags.put(tagRecord('tag-vm'));
    await db.tags.put(tagRecord('tag-del'));
    await db.tags.put(tagRecord('tag-missing'));
    await db.tags.put(tagRecord('tag-nf'));

    const vmId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-vm', op: 'upsert', payload: { name: 'VM local' } });
    const delId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-del', op: 'upsert', payload: { name: 'Del local' } });
    const missingId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-missing', op: 'upsert', payload: { name: 'Missing local' } });
    const nfId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-nf', op: 'delete' });

    const remoteVm = { ...tagRecord('tag-vm'), version: 5, name: 'VM remote' };
    const remoteDel = { ...tagRecord('tag-del'), version: 6, deletedAt: '2026-12-01T00:00:00Z' };

    fetcher.mockResolvedValueOnce(Response.json({
      results: [
        { client_mutation_id: vmId, status: 'conflict', reason: 'version_mismatch', version: 5, entity: remoteVm },
        { client_mutation_id: delId, status: 'conflict', reason: 'deleted', version: 6, entity: remoteDel },
        { client_mutation_id: missingId, status: 'conflict', reason: 'missing' },
        { client_mutation_id: nfId, status: 'not_found' },
      ],
    }));

    await engine.pushOutbox();

    expect(await db.outbox.where('clientMutationId').equals(vmId).first()).toMatchObject({
      status: 'conflict', conflictVersion: 5, conflictReason: 'version_mismatch',
    });
    expect(await db.outbox.where('clientMutationId').equals(delId).first()).toMatchObject({
      status: 'conflict', conflictVersion: 6, conflictReason: 'deleted',
    });
    expect(await db.outbox.where('clientMutationId').equals(missingId).first()).toMatchObject({
      status: 'conflict', conflictReason: 'missing',
    });
    expect(await db.outbox.where('clientMutationId').equals(nfId).first()).toMatchObject({
      status: 'failed', conflictReason: 'not_found',
    });
  });

  it('acceptRemoteConflict clears blocked and queued outbox rows, applies remoteChange, and unblocks future pulls', async () => {
    await db.tags.put(tagRecord('tag-accept'));
    const firstId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-accept', op: 'upsert', payload: { name: 'Local 1' } });
    await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-accept', op: 'upsert', payload: { colorHex: '#FF0000' } });

    const remoteV5 = { ...tagRecord('tag-accept'), version: 5, name: 'Server v5', colorHex: '#00AAFF' };
    fetcher.mockResolvedValueOnce(Response.json({
      results: [{ client_mutation_id: firstId, status: 'conflict', reason: 'version_mismatch', version: 5, entity: remoteV5 }],
    }));

    await engine.pushOutbox();
    expect(await db.outbox.count()).toBe(2);

    await engine.acceptRemoteConflict({ entityType: 'tag', entityId: 'tag-accept' });

    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-accept')).toMatchObject({ name: 'Server v5', colorHex: '#00AAFF', version: 5 });

    // Future server pulls can now update the unblocked entity.
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    fetcher.mockResolvedValueOnce(Response.json({
      lastSeq: 10,
      hasMore: false,
      changes: [{ entityType: 'tag', entityId: 'tag-accept', op: 'upsert', payload: { ...remoteV5, version: 6, name: 'Server v6' } }],
    }));
    await engine.pullDelta();
    expect(await db.tags.get('tag-accept')).toMatchObject({ name: 'Server v6', version: 6 });
  });

  it('acceptRemoteConflict without remoteChange deletes missing records or pulls when server copy is unknown', async () => {
    await db.tags.put(tagRecord('tag-missing'));
    const missingId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-missing', op: 'upsert', payload: { name: 'Gone' } });
    fetcher.mockResolvedValueOnce(Response.json({
      results: [{ client_mutation_id: missingId, status: 'conflict', reason: 'missing' }],
    }));
    await engine.pushOutbox();

    await engine.acceptRemoteConflict({ entityType: 'tag', entityId: 'tag-missing' });
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-missing')).toBeUndefined();

    // Synced entity with no remoteChange triggers a fresh snapshot when authenticated.
    api.setTokens({ accessToken: 'token', refreshToken: 'refresh' });
    await db.syncMeta.put({ id: 'sync', lastSeq: 42 });
    await db.tags.put(tagRecord('tag-stale'));
    await db.outbox.add({
      clientMutationId: 'stale-conflict', entityType: 'tag', entityId: 'tag-stale', op: 'upsert',
      baseVersion: 3, payload: { name: 'Stale local' }, createdAt: new Date().toISOString(),
      status: 'conflict', conflictReason: 'version_mismatch', retryCount: 0,
    });
    fetcher.mockResolvedValueOnce(Response.json({
      last_seq: 50,
      entities: { tags: [{ ...tagRecord('tag-stale'), version: 7, name: 'Fresh from pull' }] },
    }));

    await engine.acceptRemoteConflict({ entityType: 'tag', entityId: 'tag-stale' });
    expect(String(fetcher.mock.calls.at(-1)?.[0])).toContain('/api/v1/sync/snapshot');
    expect(await db.tags.get('tag-stale')).toMatchObject({ name: 'Fresh from pull', version: 7 });
  });

  it('keepLocalConflict coalesces edits, rebases onto conflictVersion with a new clientMutationId, and pushes successfully', async () => {
    await db.tags.put(tagRecord('tag-keep'));
    const originalId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-keep', op: 'upsert', payload: { name: 'Local edit 1' } });
    await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-keep', op: 'upsert', payload: { colorHex: '#9933FF' } });

    const remoteV5 = { ...tagRecord('tag-keep'), version: 5, name: 'Remote v5' };
    fetcher.mockResolvedValueOnce(Response.json({
      results: [{ client_mutation_id: originalId, status: 'conflict', reason: 'version_mismatch', version: 5, entity: remoteV5 }],
    }));
    await engine.pushOutbox();

    const rebasedId = await engine.keepLocalConflict({ entityType: 'tag', entityId: 'tag-keep' });
    expect(rebasedId).toBeTruthy();
    expect(rebasedId).not.toBe(originalId);

    const outbox = await db.outbox.toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      clientMutationId: rebasedId,
      status: 'pending',
      baseVersion: 5,
      payload: { name: 'Local edit 1', colorHex: '#9933FF' },
    });

    const appliedEntity = { ...tagRecord('tag-keep'), version: 6, name: 'Local edit 1', colorHex: '#9933FF' };
    fetcher.mockResolvedValueOnce(Response.json({
      results: [{ client_mutation_id: rebasedId, status: 'applied', version: 6, entity: appliedEntity }],
    }));
    await engine.pushOutbox();

    const pushedBody = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(pushedBody.mutations[0]).toMatchObject({
      client_mutation_id: rebasedId,
      base_version: 5,
      payload: { name: 'Local edit 1', color_hex: '#9933FF' },
    });
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-keep')).toMatchObject({ version: 6, name: 'Local edit 1', colorHex: '#9933FF' });
  });

  it('keepLocalConflict on a deleted conflict sends restore: true with a new clientMutationId', async () => {
    await db.tags.put(tagRecord('tag-restore'));
    const originalId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-restore', op: 'upsert', payload: { name: 'Restored tag' } });

    const remoteDeleted = { ...tagRecord('tag-restore'), version: 4, deletedAt: '2026-12-01T00:00:00Z' };
    fetcher.mockResolvedValueOnce(Response.json({
      results: [{ client_mutation_id: originalId, status: 'conflict', reason: 'deleted', version: 4, entity: remoteDeleted }],
    }));
    await engine.pushOutbox();

    const rebasedId = await engine.keepLocalConflict({ entityType: 'tag', entityId: 'tag-restore' });
    expect(rebasedId).toBeTruthy();
    expect(rebasedId).not.toBe(originalId);

    const restoredEntity = { ...tagRecord('tag-restore'), version: 5, name: 'Restored tag', deletedAt: null };
    fetcher.mockResolvedValueOnce(Response.json({
      results: [{ client_mutation_id: rebasedId, status: 'applied', version: 5, entity: restoredEntity }],
    }));
    await engine.pushOutbox();

    const pushedBody = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(pushedBody.mutations[0]).toMatchObject({
      client_mutation_id: rebasedId,
      base_version: 4,
      payload: expect.objectContaining({ name: 'Restored tag', restore: true }),
    });
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-restore')).toMatchObject({ version: 5, name: 'Restored tag', deletedAt: null });
  });

  it('dismissConflict clears terminal not_found failures and removes the stale local record', async () => {
    await db.tags.put(tagRecord('tag-gone'));
    const deleteId = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-gone', op: 'delete' });

    fetcher.mockResolvedValueOnce(Response.json({
      results: [{ client_mutation_id: deleteId, status: 'not_found' }],
    }));
    await engine.pushOutbox();
    expect(await db.outbox.toArray()).toMatchObject([{ status: 'failed', conflictReason: 'not_found' }]);

    await engine.dismissConflict({ entityType: 'tag', entityId: 'tag-gone' });

    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-gone')).toBeUndefined();
  });

  it('resolveAllConflicts supports bulk remote and bulk local resolution', async () => {
    await db.tags.put(tagRecord('tag-a'));
    await db.tags.put(tagRecord('tag-b'));
    await db.tags.put(tagRecord('tag-c'));

    const idA = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-a', op: 'upsert', payload: { name: 'Local A' } });
    const idB = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-b', op: 'upsert', payload: { name: 'Local B' } });
    const idC = await engine.enqueueMutation({ entityType: 'tag', entityId: 'tag-c', op: 'delete' });

    fetcher.mockResolvedValueOnce(Response.json({
      results: [
        { client_mutation_id: idA, status: 'conflict', reason: 'version_mismatch', version: 5, entity: { ...tagRecord('tag-a'), version: 5, name: 'Server A' } },
        { client_mutation_id: idB, status: 'conflict', reason: 'version_mismatch', version: 6, entity: { ...tagRecord('tag-b'), version: 6, name: 'Server B' } },
        { client_mutation_id: idC, status: 'not_found' },
      ],
    }));
    await engine.pushOutbox();

    // Bulk local rebases A and B, leaving terminal not_found C for dismiss/remote.
    const rebasedCount = await engine.resolveAllConflicts('local');
    expect(rebasedCount).toBe(2);
    const afterLocal = await db.outbox.toArray();
    expect(afterLocal.filter((entry) => entry.status === 'pending')).toHaveLength(2);
    expect(afterLocal.filter((entry) => entry.status === 'failed')).toHaveLength(1);

    // Bulk remote clears the remaining failed entry C.
    const dismissedCount = await engine.resolveAllConflicts('remote');
    expect(dismissedCount).toBe(1);
    expect(await db.outbox.where('status').anyOf(['conflict', 'failed']).count()).toBe(0);
  });
});

describe('ApiClient refresh lock', () => {
  it('shares one refresh across concurrent 401s and retries a late 401 with the rotated token', async () => {
    const refreshStarted = deferred<void>();
    const refreshResponse = deferred<Response>();
    const lateUnauthorized = deferred<Response>();
    const unauthorized = () => Response.json({ detail: 'Expired' }, { status: 401 });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/api/v1/auth/refresh') {
        refreshStarted.resolve();
        return refreshResponse.promise;
      }

      const bearer = new Headers(init?.headers).get('Authorization');
      if (bearer === 'Bearer access-after-refresh') return Response.json({ pathname });
      expect(bearer).toBe('Bearer expired-access');
      return pathname === '/late' ? lateUnauthorized.promise : unauthorized();
    });
    const api = new ApiClient({
      baseUrl,
      fetch: fetcher,
      tokens: { accessToken: 'expired-access', refreshToken: 'refresh-before-rotation' },
    });

    const first = api.request('/one');
    const second = api.request('/two');
    const late = api.request('/late');
    await refreshStarted.promise;
    refreshResponse.resolve(Response.json({
      access_token: 'access-after-refresh',
      refresh_token: 'refresh-after-rotation',
    }));
    await expect(Promise.all([first, second])).resolves.toEqual([
      { pathname: '/one' },
      { pathname: '/two' },
    ]);
    lateUnauthorized.resolve(unauthorized());
    await expect(late).resolves.toEqual({ pathname: '/late' });

    const refreshCalls = fetcher.mock.calls.filter(([input]) => String(input).endsWith('/api/v1/auth/refresh'));
    expect(refreshCalls).toHaveLength(1);
    expect(JSON.parse(String(refreshCalls[0]?.[1]?.body))).toEqual({ refresh_token: 'refresh-before-rotation' });
  });
});
