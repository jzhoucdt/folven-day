import Dexie, { type Table } from 'dexie';
import type { SyncEntities, SyncEntityType } from '../types/domain';
import { db, type DailyOSDB, type OutboxEntry, type SyncMeta, type TaskAttachmentUpload } from './db';

export type LocalSafetyBackupReason = 'pre-snapshot-reconcile' | 'owner-switch' | 'local-merge' | 'conflict-resolution';

export interface LocalSafetyBackup {
  id: string;
  createdAt: string;
  reason: LocalSafetyBackupReason;
  ownerUserId: string | null;
  previousOwnerUserId?: string | null;
  nextOwnerUserId?: string | null;
  entityCounts: Record<SyncEntityType, number>;
  unsyncedCount: number;
  entities: Partial<{ [T in SyncEntityType]: SyncEntities[T][] }>;
  outbox: OutboxEntry[];
  syncMeta: SyncMeta[];
  taskAttachmentUploads?: TaskAttachmentUpload[];
}

class SafetyBackupDB extends Dexie {
  backups!: Table<LocalSafetyBackup, string>;

  constructor() {
    super('dailyos-safety-backups');
    this.version(1).stores({ backups: 'id, createdAt, reason' });
  }
}

const safetyBackupDb = new SafetyBackupDB();
const retentionLimit = 5;
const unresolvedStatuses = new Set(['pending', 'conflict', 'failed']);

function emptyEntityCounts(): Record<SyncEntityType, number> {
  return {
    userProfile: 0,
    userPreferences: 0,
    project: 0,
    tag: 0,
    task: 0,
    subtask: 0,
    taskComment: 0,
    attachment: 0,
    smartFilter: 0,
    focusSession: 0,
    habit: 0,
    habitCheckin: 0,
  };
}

export async function createLocalSafetyBackup(
  options: {
    reason: LocalSafetyBackupReason;
    ownerUserId?: string | null;
    previousOwnerUserId?: string | null;
    nextOwnerUserId?: string | null;
  },
  sourceDb: DailyOSDB = db,
): Promise<LocalSafetyBackup> {
  const tables = Object.values(sourceDb.entityTables);
  const snapshot = await sourceDb.transaction('r', [...tables, sourceDb.outbox, sourceDb.syncMeta, sourceDb.taskAttachmentUploads], async () => {
    const [entityRows, outbox, syncMeta, taskAttachmentUploads] = await Promise.all([
      Promise.all((Object.entries(sourceDb.entityTables) as [SyncEntityType, Table<SyncEntities[SyncEntityType], string>][])
        .map(async ([entityType, table]) => [entityType, await table.toArray()] as const)),
      sourceDb.outbox.toArray(),
      sourceDb.syncMeta.toArray(),
      sourceDb.taskAttachmentUploads.toArray(),
    ]);
    const entities: LocalSafetyBackup['entities'] = {};
    const entityCounts = emptyEntityCounts();
    let localUnsyncedCount = 0;
    for (const [entityType, rows] of entityRows) {
      (entities as Record<SyncEntityType, SyncEntities[SyncEntityType][]>)[entityType] = rows;
      entityCounts[entityType] = rows.length;
      localUnsyncedCount += rows.filter((row) => row.version === 0).length;
    }
    return { entities, entityCounts, outbox, syncMeta, taskAttachmentUploads, localUnsyncedCount };
  });
  const backup: LocalSafetyBackup = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    reason: options.reason,
    ownerUserId: options.ownerUserId ?? null,
    previousOwnerUserId: options.previousOwnerUserId,
    nextOwnerUserId: options.nextOwnerUserId,
    entityCounts: snapshot.entityCounts,
    unsyncedCount: snapshot.outbox.filter((entry) => unresolvedStatuses.has(entry.status)).length + snapshot.localUnsyncedCount,
    entities: snapshot.entities,
    outbox: snapshot.outbox,
    syncMeta: snapshot.syncMeta,
    taskAttachmentUploads: snapshot.taskAttachmentUploads,
  };

  await safetyBackupDb.backups.put(backup);
  const verified = await safetyBackupDb.backups.get(backup.id);
  if (!verified || JSON.stringify(verified) !== JSON.stringify(backup)) {
    await safetyBackupDb.backups.delete(backup.id);
    throw new Error('Local safety backup verification failed');
  }
  const retained = await safetyBackupDb.backups.orderBy('createdAt').reverse().toArray();
  await safetyBackupDb.backups.bulkDelete(retained.slice(retentionLimit).map((entry) => entry.id));
  return verified;
}

export async function listLocalSafetyBackups(): Promise<LocalSafetyBackup[]> {
  return safetyBackupDb.backups.orderBy('createdAt').reverse().toArray();
}

export async function getLatestLocalSafetyBackup(): Promise<LocalSafetyBackup | undefined> {
  return safetyBackupDb.backups.orderBy('createdAt').reverse().first();
}

export async function restoreLocalSafetyBackup(
  backupOrId: LocalSafetyBackup | string,
  targetDb: DailyOSDB = db,
): Promise<void> {
  const backup = typeof backupOrId === 'string' ? await safetyBackupDb.backups.get(backupOrId) : backupOrId;
  if (!backup) throw new Error('Local safety backup not found');
  const tables = Object.values(targetDb.entityTables);
  await targetDb.transaction('rw', [...tables, targetDb.outbox, targetDb.syncMeta, targetDb.taskAttachmentUploads], async () => {
    for (const [entityType, table] of Object.entries(targetDb.entityTables) as [SyncEntityType, Table<SyncEntities[SyncEntityType], string>][]) {
      await table.clear();
      const rows = backup.entities[entityType];
      if (rows?.length) await table.bulkPut(rows);
    }
    await targetDb.outbox.clear();
    if (backup.outbox.length) await targetDb.outbox.bulkAdd(backup.outbox);
    await targetDb.syncMeta.clear();
    if (backup.syncMeta.length) await targetDb.syncMeta.bulkPut(backup.syncMeta);
    if (backup.taskAttachmentUploads) {
      await targetDb.taskAttachmentUploads.clear();
      if (backup.taskAttachmentUploads.length) await targetDb.taskAttachmentUploads.bulkPut(backup.taskAttachmentUploads);
    }
  });
}
