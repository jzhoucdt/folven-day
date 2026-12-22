import { apiClient } from './lib/apiClient';
import {
  matchesStorageKeyPair,
  readStorageItem,
  removeStorageItem,
  storageKeyPair,
  writeStorageItem,
} from './lib/storageKeys';
import { db, localWorkspaceDb } from './storage/db';
import { createLocalSafetyBackup } from './storage/safetyBackup';
import { mergeLocalWorkspace } from './storage/mergeLocalWorkspace';
import { LOCAL_USER_ID } from './storage/localWorkspace';

import { syncEngine } from './storage/syncEngine';
import { useAppearanceStore } from './theme/appearanceStore';
import { emptyCustomTheme, useCustomThemeStore } from './theme/customThemeStore';
import { useI18nStore } from './i18n';
import type { SyncEntities } from './types/domain';

const cacheOwnerKeyPair = storageKeyPair('folven-day-cache-owner-user-id', 'dailyos-cache-owner-user-id');
export const cacheOwnerKey = cacheOwnerKeyPair.current;
const revocationChannelName = 'folven-day-session-lifecycle';
const revocationStorageKeyPair = storageKeyPair('folven-day-session-revocation-event', 'dailyos-session-revocation-event');
const revocationChannel = (() => {
  try { return new BroadcastChannel(revocationChannelName); }
  catch { return undefined; }
})();
export const SESSION_REVOKED_NOTICE = 'session-revoked';
const cacheSwitchNoticeKeyPair = storageKeyPair('folven-day-cache-switch-notice', 'dailyos-cache-switch-notice');
export const cacheSwitchNoticeKey = cacheSwitchNoticeKeyPair.current;
export interface CacheSwitchNotice {
  backupId: string;
  previousOwnerUserId: string | null;
  nextOwnerUserId: string;
  entityCount: number;
  unsyncedCount: number;
  createdAt: string;
}
type RevocationListener = () => void;
const revocationListeners = new Set<RevocationListener>();
const cacheSwitchListeners = new Set<() => void>();
let revocationNotice = false;
let cacheSwitchNotice: CacheSwitchNotice | null = (() => {
  try {
    const stored = readStorageItem(cacheSwitchNoticeKeyPair);
    return stored ? JSON.parse(stored) as CacheSwitchNotice : null;
  } catch { return null; }
})();
let cleanupFlight: Promise<void> | undefined;
let logoutFlight: Promise<void> | undefined;
let ownerValidationFlight: { userId: string; promise: Promise<void> } | undefined;

export function subscribeRevocationNotice(listener: RevocationListener): () => void {
  revocationListeners.add(listener);
  return () => { revocationListeners.delete(listener); };
}

export function hasRevocationNotice(): boolean { return revocationNotice; }
function clearRevocationNotice(): void {
  revocationNotice = false;
  for (const listener of revocationListeners) listener();
}

function publishRevocation(): void {
  revocationNotice = true;
  for (const listener of revocationListeners) listener();
}

export function getLastCacheSwitchNotice(): CacheSwitchNotice | null { return cacheSwitchNotice; }

export function subscribeCacheSwitchNotice(listener: () => void): () => void {
  cacheSwitchListeners.add(listener);
  return () => { cacheSwitchListeners.delete(listener); };
}

export function clearCacheSwitchNotice(): void {
  cacheSwitchNotice = null;
  removeStorageItem(cacheSwitchNoticeKeyPair);
  for (const listener of cacheSwitchListeners) listener();
}

function publishCacheSwitchNotice(notice: CacheSwitchNotice): void {
  cacheSwitchNotice = notice;
  writeStorageItem(cacheSwitchNoticeKeyPair, JSON.stringify(notice));
  for (const listener of cacheSwitchListeners) listener();
}

function broadcastLogout(clearCache: boolean, ownerId?: string): void {
  const message = { type: 'logout', clearCache, ownerId };
  try { revocationChannel?.postMessage(message); } catch { /* Storage events remain available. */ }
  try {
    localStorage.setItem(revocationStorageKeyPair.current, JSON.stringify({ ...message, nonce: Date.now() }));
    localStorage.removeItem(revocationStorageKeyPair.current);
  } catch { /* BroadcastChannel remains available. */ }
}

function broadcastRevocation(): void {
  const message = { type: 'revoked', nonce: Date.now() };
  try { revocationChannel?.postMessage(message); } catch { /* Storage events remain available. */ }
  try {
    localStorage.setItem(revocationStorageKeyPair.current, JSON.stringify(message));
    localStorage.removeItem(revocationStorageKeyPair.current);
  } catch { /* BroadcastChannel remains available. */ }
}

async function wipeStorage(databases: readonly typeof db[] = [db]): Promise<void> {
  syncEngine.stop();
  if (typeof indexedDB !== 'undefined') {
    for (const database of new Set(databases)) {
      try {
        database.close();
        await database.delete();
        await database.open();
      } catch (error) {
        console.warn('Folven Day local database cleanup failed.', error);
        try { await database.open(); } catch { /* A later database operation can retry opening. */ }
      }
    }
  }
  try {
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  } catch { /* Cache Storage may be unavailable in this runtime. */ }
  try {
    for (const storage of [localStorage, sessionStorage]) {
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key !== null);
      for (const key of keys) {
        if (matchesStorageKeyPair(key, cacheOwnerKeyPair) ||
            key === 'folven-day-api-session' || key === 'dailyos-api-session' ||
            key.startsWith('folven-day-pending-preferences:') || key.startsWith('dailyos-pending-preferences:') ||
            key.startsWith('folven-day-custom-theme:account:') || key.startsWith('dailyos-custom-theme:account:') ||
            key.startsWith('folven-day-language:account:') || key.startsWith('dailyos.language:account:') ||
            key.startsWith('folven-day-focus-live-note:') || key.startsWith('dailyos:focus-live-note:') ||
            key.startsWith('folven-day-avatar:') || key.startsWith('dailyos-avatar:') ||
            key.startsWith('folven-day-tag-order:') || key.startsWith('dailyos-tag-order:') ||
            key === 'folven-day-appearance' || key === 'dailyos-appearance' ||
            key === 'folven-day-custom-theme' || key === 'dailyos-custom-theme' ||
            key === 'folven-day-custom-theme:active-scope' || key === 'dailyos-custom-theme:active-scope' ||
            key === 'folven-day-theme-vars' || key === 'dailyos-theme-vars' ||
            key === 'folven-day-nav-prefs' || key === 'dailyos-nav-prefs' ||
            key === 'folven-day-stats-canvas' || key === 'dailyos-stats-canvas' ||
            key === 'folven-day-focus-habit-links' || key === 'dailyos:focus-habit-links' ||
            key === 'folven-day-recent-colors' || key === 'dailyos:recent-colors' ||
            key === 'folven-day-android-reminders' || key === 'dailyos-android-reminders') storage.removeItem(key);
      }
    }
  } catch { /* Storage may be disabled. */ }
}

function resetMemoryStores(): void {
  useAppearanceStore.getState().applyAppearancePreferences({ theme: 'system', sleepModeEnabled: false });
  useCustomThemeStore.setState({ theme: emptyCustomTheme(), scope: null, updatedAt: null, editCount: 0 });
  useI18nStore.getState().selectScope(null);
}

async function clearLocalSession(clearCache: boolean, broadcast: boolean, forced = false): Promise<void> {
  const owner = apiClient.getUserId();
  const previousDb = db;
  apiClient.setTokens(null);
  resetMemoryStores();
  if (clearCache) {
    await wipeStorage(previousDb === db ? [db] : [previousDb, db]);
    removeStorageItem(cacheOwnerKeyPair);
  } else if (owner) {
    writeStorageItem(cacheOwnerKeyPair, LOCAL_USER_ID);
  }
  if (broadcast) {
    if (forced) broadcastRevocation();
    else broadcastLogout(clearCache, owner);
  }
}

export async function forceSessionRevocation(options: { broadcast?: boolean } = {}): Promise<void> {
  if (cleanupFlight) return cleanupFlight;
  publishRevocation();
  cleanupFlight = clearLocalSession(true, options.broadcast !== false, true).finally(() => { cleanupFlight = undefined; });
  return cleanupFlight;
}

apiClient.subscribeRevocation(() => { void forceSessionRevocation(); });

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (!matchesStorageKeyPair(event.key, revocationStorageKeyPair) || !event.newValue) return;
    let message: { type?: string; clearCache?: boolean } = {};
    try { message = JSON.parse(event.newValue); } catch { return; }
    if (message.type === 'revoked') void forceSessionRevocation({ broadcast: false });
    else if (message.type === 'logout') void clearLocalSession(message.clearCache === true, false);
  });
  revocationChannel?.addEventListener('message', (event) => {
    if (event.data?.type === 'revoked') void forceSessionRevocation({ broadcast: false });
    else if (event.data?.type === 'logout') void clearLocalSession(event.data.clearCache === true, false);
  });
}

export interface PendingSyncCounts {
  outboxCount: number;
  attachmentUploadCount: number;
}

export async function getPendingSyncCounts(userId = apiClient.getUserId()): Promise<PendingSyncCounts> {
  if (!userId) return { outboxCount: 0, attachmentUploadCount: 0 };
  const database = db;
  const [entries, uploads] = await Promise.all([
    database.outbox.toArray(),
    database.taskAttachmentUploads.where('userId').equals(userId).toArray(),
  ]);
  const owned = await Promise.all(entries.map(async (entry) => {
    if (entry.entityType === 'userProfile') return entry.entityId === userId;
    const entity = await database.entityTable(entry.entityType).get(entry.entityId);
    const payloadOwner = (entry.payload as { userId?: string } | null)?.userId;
    return entity && 'userId' in entity ? entity.userId === userId : payloadOwner === userId;
  }));
  return {
    outboxCount: owned.filter(Boolean).length,
    attachmentUploadCount: uploads.filter((upload) => !upload.uploaded).length,
  };
}

export async function getPendingOutboxCount(userId = apiClient.getUserId()): Promise<number> {
  return (await getPendingSyncCounts(userId)).outboxCount;
}

/** Counts visible tasks and calendar events in the active local workspace. */
export async function getLocalTaskCount(userId = apiClient.getUserId() ?? LOCAL_USER_ID): Promise<number> {
  return db.tasks.where('userId').equals(userId).filter((task) => task.deletedAt === null).count();
}

/** Snapshot an account workspace into the signed-out workspace before disconnecting. */
async function preserveWorkspaceLocally(userId: string): Promise<void> {
  const local = localWorkspaceDb;
  const source = db;
  if (source === local) return;
  const workspace = apiClient.getWorkspaceKey();
  const types = Object.keys(source.entityTables) as (keyof typeof source.entityTables)[];
  const [rows, uploads] = await source.transaction('r', [...Object.values(source.entityTables), source.taskAttachmentUploads], async () =>
    Promise.all([
      Promise.all(types.map(async (type) => [type, await source.entityTable(type).toArray()] as const)),
      source.taskAttachmentUploads.where('userId').equals(userId).toArray(),
    ]));
  const active = new Map(rows.map(([type, values]) => [type, values.filter((row) => {
    const owner = type === 'userProfile' ? row.id : 'userId' in row ? row.userId : undefined;
    return owner === userId && row.deletedAt === null;
  })]));
  const taskIds = new Set(active.get('task')?.map(({ id }) => id));
  await local.transaction('rw', [...Object.values(local.entityTables), local.taskAttachmentUploads, local.syncMeta], async () => {
    for (const type of types) {
      if (type === 'userProfile') continue;
      const table = local.entityTable(type);
      const copies = (active.get(type) ?? []).map((row) => ({
        ...row, id: type === 'userPreferences' ? LOCAL_USER_ID : row.id, userId: LOCAL_USER_ID,
        // A local edit resets the version to zero. Untouched copies are never queued again.
        version: Math.max(row.version, 1), offlineWorkspace: workspace,
      })) as SyncEntities[typeof type][];
      await table.bulkPut(copies);
    }
    await local.taskAttachmentUploads.bulkPut(uploads.filter(({ taskId }) => taskIds.has(taskId))
      .map((upload) => ({ ...upload, userId: LOCAL_USER_ID, offlineWorkspace: workspace })));
    await local.syncMeta.put({ id: 'local-merge', lastSeq: 0, mergeTarget: workspace });
  });
}

export async function flushPendingOutbox(): Promise<void> {
  const userId = apiClient.getUserId();
  if (!userId) return;
  const initial = await getPendingSyncCounts(userId);
  if (initial.outboxCount + initial.attachmentUploadCount === 0) return;
  if (!navigator.onLine) {
    throw new Error('Pending changes cannot synchronize while offline.');
  }
  const workspace = apiClient.getWorkspaceKey();
  await syncEngine.pushOutbox();
  const remaining = await getPendingSyncCounts(userId);
  if (apiClient.getWorkspaceKey() !== workspace || remaining.outboxCount + remaining.attachmentUploadCount > 0) {
    throw new Error('Pending changes could not be synchronized yet.');
  }
}

/** Switch servers without deleting the current account's isolated IndexedDB. */
export function disconnectForServerSwitch(nextServerUrl: string): void {
  syncEngine.stop();
  apiClient.setTokens(null);
  resetMemoryStores();
  apiClient.setBaseUrl(nextServerUrl);
}

export async function completeLogout(options: { clearCache: boolean }): Promise<void> {
  logoutFlight ??= disconnect(options).finally(() => { logoutFlight = undefined; });
  return logoutFlight;
}

async function disconnect({ clearCache }: { clearCache: boolean }): Promise<void> {
  const owner = apiClient.getUserId();
  const sessionId = apiClient.getSessionId();
  const workspace = apiClient.getWorkspaceKey();
  const engine = syncEngine;
  engine.stop();
  if (!clearCache && owner) {
    try {
      await preserveWorkspaceLocally(owner);
    } catch (error) {
      if (apiClient.getWorkspaceKey() === workspace) engine.start();
      throw error;
    }
  }
  if (apiClient.getWorkspaceKey() !== workspace || apiClient.getSessionId() !== sessionId) return;
  const revoke = sessionId ? apiClient.revokeSession(sessionId).catch(() => undefined) : Promise.resolve();
  await clearLocalSession(clearCache, true, false);
  await revoke;
}

export async function ensureCacheOwner(userId: string): Promise<void> {
  if (!userId) return;
  if (ownerValidationFlight) {
    if (ownerValidationFlight.userId === userId) return ownerValidationFlight.promise;
    await ownerValidationFlight.promise;
    return ensureCacheOwner(userId);
  }
  const promise = validateCacheOwner(userId).finally(() => { ownerValidationFlight = undefined; });
  ownerValidationFlight = { userId, promise };
  return promise;
}

async function validateCacheOwner(userId: string): Promise<void> {
  const storedOwner = readStorageItem(cacheOwnerKeyPair);
  const workspace = apiClient.getWorkspaceKey();
  if (storedOwner === null || storedOwner === LOCAL_USER_ID) {
    const merged = await mergeLocalWorkspace(localWorkspaceDb, db, userId, workspace);
    if (merged) {
      writeStorageItem(cacheOwnerKeyPair, userId);
      if (apiClient.getUserId() === userId) {
        clearRevocationNotice();
        syncEngine.start({ hydrateSnapshot: true });
      }
      return;
    }
  }
  if (storedOwner !== userId) {
    const cache = await db.transaction('r', [...Object.values(db.entityTables), db.outbox], async () => {
      const entityRows = await Promise.all(Object.values(db.entityTables).map((table) => table.toArray()));
      const outbox = await db.outbox.toArray();
      const entities = entityRows.flat();
      const entityCount = entities.length;
      const ownerIds = new Set(entities.flatMap((entity) =>
        'userId' in entity && typeof entity.userId === 'string' ? [entity.userId] : []));
      const hasDifferentOwnedRows = [...ownerIds].some((ownerId) => ownerId !== userId && ownerId !== LOCAL_USER_ID);
      const hasData = entityCount > 0 || outbox.length > 0;
      const ownerSwitch = hasDifferentOwnedRows || (ownerIds.size === 0 && storedOwner !== null && storedOwner !== LOCAL_USER_ID && hasData);
      const unsyncedCount = outbox.filter((entry) =>
        entry.status === 'pending' || entry.status === 'conflict' || entry.status === 'failed').length +
        entities.filter((entity) => entity.version === 0).length;
      return { entityCount, hasData, ownerSwitch, unsyncedCount };
    });
    if (cache.ownerSwitch && cache.hasData) {
      const backup = await createLocalSafetyBackup({
        reason: 'owner-switch',
        ownerUserId: storedOwner,
        previousOwnerUserId: storedOwner,
        nextOwnerUserId: userId,
      }, db);
      if (cache.unsyncedCount > 0) {
        publishCacheSwitchNotice({
          backupId: backup.id,
          previousOwnerUserId: storedOwner,
          nextOwnerUserId: userId,
          entityCount: cache.entityCount,
          unsyncedCount: cache.unsyncedCount,
          createdAt: backup.createdAt,
        });
      }
      await wipeStorage();
      resetMemoryStores();
    }
    writeStorageItem(cacheOwnerKeyPair, userId);
  }
  if (apiClient.getUserId() !== userId) return;
  clearRevocationNotice();
  syncEngine.start();
}
