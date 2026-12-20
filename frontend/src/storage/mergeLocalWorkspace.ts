import type { SyncEntities, SyncEntityType, VersionedEntity } from '../types/domain';
import type { DailyOSDB, OutboxEntry } from './db';
import { LOCAL_USER_ID } from './localWorkspace';
import { createLocalSafetyBackup } from './safetyBackup';

type OwnedRow = VersionedEntity & { userId?: string };

const isLocalOwner = (owner?: string) => !owner || owner === LOCAL_USER_ID;
const rowOwner = (type: SyncEntityType, row: OwnedRow) => type === 'userProfile' ? row.id : row.userId;
const mutationOwner = ({ payload }: OutboxEntry) => (payload as { userId?: string } | null)?.userId;
const entityTypes = (database: DailyOSDB) => Object.keys(database.entityTables) as SyncEntityType[];

function normalizePayload(type: SyncEntityType, row: OwnedRow): OutboxEntry['payload'] {
  const { id, version, createdAt, updatedAt, deletedAt, userId, ...fields } = row;
  if (type === 'userPreferences') {
    const { userId: _userId, ...preferences } = fields as Record<string, unknown>;
    return preferences;
  }
  if (type === 'userProfile') {
    const { nickname, bio, avatarFileId } = row as SyncEntities['userProfile'];
    return { nickname, bio, avatarFileId };
  }
  return { ...fields, userId, createdAt };
}

/** Uses the exact backed-up rows as input so edits arriving from another tab remain on the device. */
export async function mergeLocalWorkspace(source: DailyOSDB, target: DailyOSDB, userId: string, workspace: string): Promise<boolean> {
  const types = entityTypes(source);
  const pendingMerge = await source.syncMeta.get('local-merge');
  if (source !== target && pendingMerge?.mergeTarget && pendingMerge.mergeTarget !== workspace) return false;

  const eligible = await source.transaction('r', [...Object.values(source.entityTables), source.outbox, source.taskAttachmentUploads], async () => {
    const [tables, entries, uploads] = await Promise.all([
      Promise.all(types.map(async (type) => [type, await source.entityTable(type).toArray()] as const)),
      source.outbox.toArray(),
      source.taskAttachmentUploads.toArray(),
    ]);
    return tables.every(([type, rows]) => rows.every((row) => isLocalOwner(rowOwner(type, row)))) &&
      entries.every((entry) => isLocalOwner(mutationOwner(entry))) && uploads.every((upload) => isLocalOwner(upload.userId)) &&
      (tables.some(([, rows]) => rows.some((row) => row.version === 0)) || entries.length > 0 || uploads.length > 0);
  });
  if (!eligible) return false;

  const backup = await createLocalSafetyBackup({
    reason: 'local-merge', ownerUserId: LOCAL_USER_ID, previousOwnerUserId: LOCAL_USER_ID, nextOwnerUserId: userId,
  }, source);
  if (!types.every((type) => backup.entities[type]?.every((row) => isLocalOwner(rowOwner(type, row)))) ||
      !backup.outbox.every((entry) => isLocalOwner(mutationOwner(entry))) ||
      !(backup.taskAttachmentUploads ?? []).every((upload) => isLocalOwner(upload.userId))) return false;

  const marker = { id: 'local-merge', lastSeq: 0, mergeTarget: workspace } as const;
  // The source claim prevents an interrupted transfer from being retried into a different account.
  const allTables = (database: DailyOSDB) => [...Object.values(database.entityTables), database.outbox, database.syncMeta, database.taskAttachmentUploads];

  await target.transaction('rw', allTables(target), async () => {
    for (const type of types) {
      const table = target.entityTable(type);
      const candidates = backup.entities[type]?.filter((row) => row.version === 0 && !row.deletedAt) ?? [];
      // Parents must be created before children, including projects nested beyond a single batch.
      if (type === 'project') {
        const projects = new Map((candidates as SyncEntities['project'][]).map((project) => [project.id, project]));
        const depth = (row: SyncEntities['project']) => {
          const seen = new Set([row.id]);
          let parent = row.parentId;
          while (parent && !seen.has(parent) && projects.has(parent)) {
            seen.add(parent);
            parent = projects.get(parent)?.parentId ?? null;
          }
          return seen.size;
        };
        (candidates as SyncEntities['project'][]).sort((first, second) => depth(first) - depth(second));
      }
      for (const row of candidates) {
        const id = type === 'userProfile' || type === 'userPreferences' ? userId : row.id;
        const existing = await table.get(id);
        const transferred = { ...existing, ...row, id, userId, version: existing?.version ?? 0 };
        const pair: [SyncEntityType, string] = [type, id];
        const queued = await target.outbox.where('[entityType+entityId]').equals(pair).first();
        const localEntry = backup.outbox.find((entry) => entry.entityType === type && entry.entityId === row.id && entry.op === 'upsert');
        await table.put(transferred);
        const patch = { op: 'upsert' as const, payload: normalizePayload(type, transferred), status: 'pending' as const,
          retryCount: 0, baseVersion: existing?.version || null };
        if (queued?.queueId !== undefined && existing?.version === 0) {
          await target.outbox.update(queued.queueId, patch);
        } else {
          await target.outbox.add({ ...patch, clientMutationId: !queued && localEntry?.clientMutationId || crypto.randomUUID(),
            entityType: type, entityId: id, createdAt: localEntry?.createdAt ?? row.createdAt });
        }
      }
    }
    for (const upload of backup.taskAttachmentUploads ?? []) {
      const task = await target.tasks.get(upload.taskId);
      if (task && !task.deletedAt) await target.taskAttachmentUploads.put({ ...upload, userId, uploaded: undefined, error: undefined });
    }
    await target.syncMeta.put(marker);
  });
  return true;
}
