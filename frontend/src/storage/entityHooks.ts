import { liveQuery, type Table } from 'dexie';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { apiClient } from '../lib/apiClient';
import type { SyncEntities, SyncEntityType } from '../types/domain';
import { getDb } from './db';
import { LOCAL_USER_ID } from './localWorkspace';
import { getSyncEngine } from './syncEngine';

const subscribeToUser = (listener: () => void) => apiClient.subscribeSession(listener);

export function readUserId(): string {
  return apiClient.getUserId() ?? LOCAL_USER_ID;
}

export function useUserId(): string {
  return useSyncExternalStore(subscribeToUser, readUserId, () => '');
}

export function useEntities<T extends SyncEntityType>(entityType: T): SyncEntities[T][] {
  return useEntitySnapshot(entityType).entities;
}

export function useTaskEntities() {
  const engine = getSyncEngine();
  const initialSyncComplete = useSyncExternalStore(engine.subscribeInitialSync, engine.hasCompletedInitialSync, () => false);
  const { entities, readAfterSync } = useEntitySnapshot('task', initialSyncComplete);
  return { entities, ready: initialSyncComplete && readAfterSync };
}

function useEntitySnapshot<T extends SyncEntityType>(entityType: T, initialSyncComplete = false) {
  const userId = useUserId();
  const table = getDb().entityTable(entityType) as Table<SyncEntities[T] & { deletedAt?: string | null }, string>;
  const [snapshot, setSnapshot] = useState({ table, userId, entities: [] as SyncEntities[T][], readAfterSync: false });
  useEffect(() => {
    if (!userId) return;
    // Resubscribe after the initial pull commits so a stale empty read cannot end hydration.
    const subscription = liveQuery(() => table.toArray()).subscribe({
      next: (rows) => setSnapshot({
        table, userId, readAfterSync: initialSyncComplete,
        entities: rows.filter((row) => {
          const owned = row as SyncEntities[T] & { userId?: string };
          return (entityType === 'userProfile' ? owned.id === userId :
            owned.userId === userId || (userId === LOCAL_USER_ID && !owned.userId && owned.version === 0)) && !owned.deletedAt;
        }),
      }),
      error: (error: unknown) => console.error('DailyOS local data subscription failed', error),
    });
    return () => subscription.unsubscribe();
  }, [entityType, initialSyncComplete, table, userId]);
  return snapshot.table === table && snapshot.userId === userId ? snapshot : { entities: [], readAfterSync: false };
}

export async function upsertEntity<T extends Exclude<SyncEntityType, 'userProfile' | 'userPreferences'>>(
  entityType: T, entityId: string, payload: Partial<SyncEntities[T]>,
): Promise<string> {
  const userId = readUserId();
  return getSyncEngine().enqueueMutation({ entityType, entityId, op: 'upsert', payload: { ...payload, userId } as Partial<SyncEntities[T]> });
}

export async function deleteEntity<T extends Exclude<SyncEntityType, 'userProfile' | 'userPreferences'>>(
  entityType: T, entityId: string,
): Promise<string> {
  return getSyncEngine().enqueueMutation({ entityType, entityId, op: 'delete' });
}
