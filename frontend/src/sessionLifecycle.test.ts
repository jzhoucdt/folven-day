import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  userId: 'account-a' as string | undefined,
  setTokens: vi.fn(), setBaseUrl: vi.fn(), revokeSession: vi.fn(async () => undefined),
  stop: vi.fn(), start: vi.fn(), syncNow: vi.fn(), pushOutbox: vi.fn(async () => undefined),
  dbClose: vi.fn(), dbDelete: vi.fn(async () => undefined), dbOpen: vi.fn(async () => undefined),
  outboxEntries: [] as { entityType: string; entityId: string; status: string }[],
  attachmentUploads: [] as { id: string; userId: string; uploaded?: unknown }[],
  entityRows: new Map<string, { userId?: string; version?: number; id?: string }>(),
  safetyBackup: vi.fn(async (options: { reason: string }) => ({
    id: 'backup-owner-switch', createdAt: new Date().toISOString(), reason: options.reason,
    entityCounts: {}, unsyncedCount: 1, entities: {}, outbox: [], syncMeta: [], ownerUserId: null,
  })),
  appearanceReset: vi.fn(), customReset: vi.fn(), languageReset: vi.fn(),
  syncMetaPut: vi.fn(),
}));

vi.mock('./lib/apiClient', () => ({
  apiClient: {
    getUserId: () => mocks.userId,
    getWorkspaceKey: () => mocks.userId ?? '',
    getSessionId: () => 'session-a',
    getAccessToken: () => mocks.userId ? 'token' : undefined,
    setTokens: mocks.setTokens.mockImplementation((tokens) => { mocks.userId = tokens?.userId; }),
    setBaseUrl: mocks.setBaseUrl,
    revokeSession: mocks.revokeSession,
    subscribeRevocation: () => () => undefined,
  },
}));
vi.mock('./storage/db', () => {
  const db = {
    close: mocks.dbClose,
    delete: mocks.dbDelete,
    open: mocks.dbOpen,
    transaction: async (_mode: string, _tables: unknown[], callback: () => Promise<unknown>) => callback(),
    entityTables: { tags: { toArray: async () => [...mocks.entityRows.values()] } },
    tasks: { where: () => ({ equals: () => ({ filter: () => ({ count: async () => 0 }) }) }) },
    outbox: {
      where: () => ({ equals: () => ({ toArray: async () => mocks.outboxEntries }) }),
      toArray: async () => mocks.outboxEntries,
    },
    entityTable: () => ({ get: async (id: string) => mocks.entityRows.get(id) }),
    syncMeta: { put: mocks.syncMetaPut },
    taskAttachmentUploads: { where: () => ({ equals: (userId: string) => ({ toArray: async () => mocks.attachmentUploads.filter((upload) => upload.userId === userId) }) }) },
  };
  return { getDb: () => db, getPreviousAccountDb: () => undefined, syncWorkspaceDatabase: () => db, localWorkspaceDb: db };
});
vi.mock('./storage/mergeLocalWorkspace', () => ({ mergeLocalWorkspace: async () => false }));
vi.mock('./storage/safetyBackup', () => ({ createLocalSafetyBackup: mocks.safetyBackup }));
vi.mock('./storage/syncEngine', () => {
  const engine = { stop: mocks.stop, start: mocks.start, syncNow: mocks.syncNow, pushOutbox: mocks.pushOutbox };
  return {
    getSyncEngine: () => engine,
    setSessionRevokedHandler: vi.fn(),
  };
});
vi.mock('./theme/appearanceStore', () => ({ useAppearanceStore: { getState: () => ({ applyAppearancePreferences: mocks.appearanceReset }) } }));
vi.mock('./theme/customThemeStore', () => ({
  emptyCustomTheme: () => ({ version: 1, light: {}, dark: {} }),
  useCustomThemeStore: { setState: mocks.customReset },
}));
vi.mock('./i18n', () => ({ useI18nStore: { getState: () => ({ selectScope: mocks.languageReset }) } }));

describe('session lifecycle', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.userId = 'account-a';
    mocks.setTokens.mockClear();
    mocks.setBaseUrl.mockClear();
    mocks.revokeSession.mockClear();
    mocks.dbClose.mockClear();
    mocks.dbDelete.mockClear();
    mocks.dbOpen.mockClear();
    mocks.outboxEntries = [];
    mocks.attachmentUploads = [];
    mocks.entityRows.clear();
    mocks.safetyBackup.mockClear();
    mocks.syncMetaPut.mockClear();
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal('indexedDB', {});
    vi.stubGlobal('caches', { keys: async () => [], delete: vi.fn(async () => true) });
  });

  it('counts pending outbox mutations for the active user only', async () => {
    mocks.outboxEntries = [
      { entityType: 'task', entityId: 'a1', status: 'pending' },
      { entityType: 'task', entityId: 'b1', status: 'pending' },
    ];
    mocks.entityRows.set('a1', { userId: 'account-a' });
    mocks.entityRows.set('b1', { userId: 'account-b' });
    const lifecycle = await import('./sessionLifecycle');
    await expect(lifecycle.getPendingOutboxCount()).resolves.toBe(1);
  });

  it('counts conflicted and failed local mutations as still unsynchronized', async () => {
    mocks.outboxEntries = [
      { entityType: 'task', entityId: 'a1', status: 'conflict' },
      { entityType: 'task', entityId: 'a2', status: 'failed' },
      { entityType: 'task', entityId: 'a3', status: 'pending' },
    ];
    for (const id of ['a1', 'a2', 'a3']) mocks.entityRows.set(id, { userId: 'account-a' });
    const lifecycle = await import('./sessionLifecycle');
    await expect(lifecycle.getPendingOutboxCount()).resolves.toBe(3);
    await expect(lifecycle.flushPendingOutbox()).rejects.toThrow('could not be synchronized');
    expect(mocks.pushOutbox).toHaveBeenCalledOnce();
  });

  it('counts current-user attachment uploads without uploaded metadata and ignores other users or uploaded files', async () => {
    mocks.attachmentUploads = [
      { id: 'pending-a', userId: 'account-a' },
      { id: 'pending-b', userId: 'account-b' },
      { id: 'uploaded-a', userId: 'account-a', uploaded: { id: 'remote-file' } },
    ];
    mocks.outboxEntries = [{ entityType: 'task', entityId: 'a1', status: 'pending' }];
    mocks.entityRows.set('a1', { userId: 'account-a' });
    const lifecycle = await import('./sessionLifecycle');
    await expect(lifecycle.getPendingSyncCounts()).resolves.toEqual({ outboxCount: 1, attachmentUploadCount: 1 });
  });

  it('clears the session and stops sync for a server switch while retaining account IndexedDB', async () => {
    const lifecycle = await import('./sessionLifecycle');
    lifecycle.disconnectForServerSwitch('https://server-b.example.test');
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.setTokens).toHaveBeenCalledWith(null);
    expect(mocks.setBaseUrl).toHaveBeenCalledWith('https://server-b.example.test');
    expect(mocks.syncMetaPut).toHaveBeenCalledWith({ id: 'sync', lastSeq: 0 });
    expect(mocks.dbDelete).not.toHaveBeenCalled();
  });

  it('does not report an offline pending outbox as flushed', async () => {
    mocks.outboxEntries = [{ entityType: 'task', entityId: 'a1', status: 'pending' }];
    mocks.entityRows.set('a1', { userId: 'account-a' });
    vi.stubGlobal('navigator', Object.create(navigator, { onLine: { value: false } }));
    const lifecycle = await import('./sessionLifecycle');
    await expect(lifecycle.flushPendingOutbox()).rejects.toThrow('offline');
  });

  it('retains database cache on logout while immediately clearing the local session', async () => {
    const lifecycle = await import('./sessionLifecycle');
    await lifecycle.completeLogout({ clearCache: false });
    expect(mocks.setTokens).toHaveBeenCalledWith(null);
    expect(mocks.revokeSession).toHaveBeenCalledWith('session-a');
    expect(mocks.syncMetaPut).toHaveBeenCalledWith({ id: 'sync', lastSeq: 0 });
    expect(mocks.dbDelete).not.toHaveBeenCalled();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBe('local');
  });

  it('clears IndexedDB, Cache Storage, scoped storage, and stores on explicit cache wipe', async () => {
    const cacheDelete = vi.fn(async () => true);
    vi.stubGlobal('caches', { keys: async () => ['dailyos-cache'], delete: cacheDelete });
    localStorage.setItem('dailyos-pending-preferences:account-a', '{}');
    localStorage.setItem('dailyos-nav-prefs', '{}');
    const lifecycle = await import('./sessionLifecycle');
    await lifecycle.completeLogout({ clearCache: true });
    expect(mocks.dbDelete).toHaveBeenCalledOnce();
    expect(cacheDelete).toHaveBeenCalledWith('dailyos-cache');
    expect(localStorage.getItem('dailyos-pending-preferences:account-a')).toBeNull();
    expect(localStorage.getItem('dailyos-nav-prefs')).toBeNull();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBeNull();
    expect(mocks.appearanceReset).toHaveBeenCalledWith({ theme: 'system', sleepModeEnabled: false });
    expect(mocks.customReset).toHaveBeenCalled();
    expect(mocks.languageReset).toHaveBeenCalledWith(null);
  });

  it('wipes storage on forced revocation and publishes the lock notice', async () => {
    const lifecycle = await import('./sessionLifecycle');
    localStorage.setItem('dailyos-pending-preferences:account-a', '{}');
    await lifecycle.forceSessionRevocation();
    expect(mocks.dbDelete).toHaveBeenCalledOnce();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBeNull();
    expect(localStorage.getItem('dailyos-pending-preferences:account-a')).toBeNull();
    expect(lifecycle.hasRevocationNotice()).toBe(true);
  });

  it('backs up local data before wiping on an owner switch and publishes an unsynced notice', async () => {
    const lifecycle = await import('./sessionLifecycle');
    localStorage.setItem(lifecycle.cacheOwnerKey, 'account-a');
    mocks.entityRows.set('owned-a', { id: 'owned-a', userId: 'account-a', version: 2 });
    mocks.outboxEntries = [{ entityType: 'tag', entityId: 'owned-a', status: 'conflict' }];
    mocks.userId = 'account-b';
    await lifecycle.ensureCacheOwner('account-b');
    expect(mocks.safetyBackup).toHaveBeenCalledWith(expect.objectContaining({
      reason: 'owner-switch', previousOwnerUserId: 'account-a', nextOwnerUserId: 'account-b',
    }), expect.anything());
    expect(mocks.dbDelete).toHaveBeenCalledOnce();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBe('account-b');
    expect(lifecycle.getLastCacheSwitchNotice()).toMatchObject({
      backupId: 'backup-owner-switch', previousOwnerUserId: 'account-a', nextOwnerUserId: 'account-b',
      entityCount: 1, unsyncedCount: 1,
    });
    expect(mocks.start).toHaveBeenCalled();
  });

  it('retains unowned or current-user rows when the stored cache owner is missing', async () => {
    const lifecycle = await import('./sessionLifecycle');
    mocks.entityRows.set('owned-a', { id: 'owned-a', userId: 'account-a', version: 0 });
    mocks.userId = 'account-a';
    await lifecycle.ensureCacheOwner('account-a');
    expect(mocks.dbDelete).not.toHaveBeenCalled();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBe('account-a');
    expect(mocks.safetyBackup).not.toHaveBeenCalled();
  });

  it('keeps a retained cache when the same user signs back in', async () => {
    const lifecycle = await import('./sessionLifecycle');
    localStorage.setItem(lifecycle.cacheOwnerKey, 'account-a');
    await lifecycle.ensureCacheOwner('account-a');
    expect(mocks.dbDelete).not.toHaveBeenCalled();
    expect(mocks.start).toHaveBeenCalled();
  });

  it('locks and wipes when a sibling tab broadcasts revocation', async () => {
    const channels: { emit: (data: unknown) => void }[] = [];
    class FakeBroadcastChannel {
      private handler?: (event: MessageEvent) => void;
      constructor() { channels.push({ emit: (data) => this.handler?.({ data } as MessageEvent) }); }
      addEventListener(_type: string, handler: (event: MessageEvent) => void) { this.handler = handler; }
      postMessage() {}
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    const lifecycle = await import('./sessionLifecycle');
    channels[0]?.emit({ type: 'revoked' });
    await vi.waitFor(() => expect(mocks.dbDelete).toHaveBeenCalled());
    expect(lifecycle.hasRevocationNotice()).toBe(true);
  });

  it('uses the storage event fallback to lock and wipe a sibling tab', async () => {
    const lifecycle = await import('./sessionLifecycle');
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'dailyos-session-revocation-event',
      newValue: JSON.stringify({ type: 'revoked', nonce: Date.now() }),
    }));
    await vi.waitFor(() => expect(mocks.dbDelete).toHaveBeenCalled());
    expect(lifecycle.hasRevocationNotice()).toBe(true);
  });
});
