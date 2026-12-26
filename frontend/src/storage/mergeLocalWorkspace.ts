import type { SyncEntities, SyncEntityType, VersionedEntity } from '../types/domain';
import type { DailyOSDB, OutboxEntry } from './db';
import { LOCAL_USER_ID } from './localWorkspace';
import { createLocalSafetyBackup } from './safetyBackup';

type OwnedRow = VersionedEntity & { userId?: string; offlineWorkspace?: string };

const isLocalOwner = (owner?: string) => !owner || owner === LOCAL_USER_ID;
const rowOwner = (type: SyncEntityType, row: OwnedRow) => type === 'userProfile' ? row.id : row.userId;
const mutationOwner = ({ payload }: OutboxEntry) => (payload as { userId?: string } | null)?.userId;
const entityTypes = (database: DailyOSDB) => Object.keys(database.entityTables) as SyncEntityType[];
const matchesWorkspace = (row: { offlineWorkspace?: string }, workspace: string) =>
  !row.offlineWorkspace || row.offlineWorkspace === workspace;

function normalizePayload(type: SyncEntityType, row: OwnedRow): OutboxEntry['payload'] {
  const { id, version, createdAt, updatedAt, deletedAt, userId, offlineWorkspace, ...fields } = row;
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
  if (source !== target && pendingMerge?.mergeTarget === workspace && pendingMerge.lastSeq > 0) {
    const hasNewRows = await source.transaction('r', [...Object.values(source.entityTables), source.taskAttachmentUploads], async () => {
      const rows = await Promise.all(types.map((type) => source.entityTable(type).toArray()));
      return rows.some((entities) => entities.some((row) => row.version === 0 && matchesWorkspace(row as OwnedRow, workspace))) ||
        await source.taskAttachmentUploads.filter((upload) => matchesWorkspace(upload, workspace)).count() > 0;
    });
    if (!hasNewRows) return true;
  }

  const eligible = await source.transaction('r', [...Object.values(source.entityTables), source.outbox, source.taskAttachmentUploads], async () => {
    const [tables, entries, uploads] = await Promise.all([
      Promise.all(types.map(async (type) => [type, await source.entityTable(type).toArray()] as const)),
      source.outbox.toArray(),
      source.taskAttachmentUploads.toArray(),
    ]);
    return tables.every(([type, rows]) => rows.every((row) => isLocalOwner(rowOwner(type, row)))) &&
      entries.every((entry) => isLocalOwner(mutationOwner(entry))) && uploads.every((upload) => isLocalOwner(upload.userId)) &&
      (tables.some(([, rows]) => rows.some((row) => row.version === 0 && matchesWorkspace(row as OwnedRow, workspace))) ||
        uploads.some((upload) => matchesWorkspace(upload, workspace)));
  });
  if (!eligible) return false;

  const backup = await createLocalSafetyBackup({
    reason: 'local-merge', ownerUserId: LOCAL_USER_ID, previousOwnerUserId: LOCAL_USER_ID, nextOwnerUserId: userId,
  }, source);
  if (!types.every((type) => backup.entities[type]?.every((row) => isLocalOwner(rowOwner(type, row)))) ||
      !backup.outbox.every((entry) => isLocalOwner(mutationOwner(entry))) ||
      !(backup.taskAttachmentUploads ?? []).every((upload) => isLocalOwner(upload.userId))) return false;

  const marker = { id: 'local-merge', lastSeq: 1, mergeTarget: workspace } as const;
  // Keep the target transaction focused on account records and outbox entries.
  const allTables = (database: DailyOSDB) => [...Object.values(database.entityTables), database.outbox, database.syncMeta, database.taskAttachmentUploads];

  await target.transaction('rw', allTables(target), async () => {
    const locallyCompletedRepeats = new Set<string>();
    for (const entry of backup.outbox) {
      if (entry.entityType !== 'task' || entry.op !== 'upsert') continue;
      const { status } = entry.payload as Partial<SyncEntities['task']> ?? {};
      if (status === 'completed' && entry.recurrenceHandled) locallyCompletedRepeats.add(entry.entityId);
      else if (status !== undefined && status !== 'completed') locallyCompletedRepeats.delete(entry.entityId);
    }
    for (const type of types) {
      const table = target.entityTable(type);
      const candidates = (backup.entities[type] as OwnedRow[] | undefined)?.filter((row) =>
        row.version === 0 && !row.deletedAt && matchesWorkspace(row, workspace)) ?? [];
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
        const { offlineWorkspace, ...fields } = row;
        const transferred = { ...existing, ...fields, id, userId, version: existing?.version ?? 0 } as SyncEntities[typeof type];
        const pair: [SyncEntityType, string] = [type, id];
        const queued = await target.outbox.where('[entityType+entityId]').equals(pair).first();
        if (existing && existing.updatedAt === row.updatedAt &&
            JSON.stringify(normalizePayload(type, existing)) === JSON.stringify(normalizePayload(type, transferred))) continue;
        const localEntry = backup.outbox.find((entry) => entry.entityType === type && entry.entityId === row.id && entry.op === 'upsert');
        await table.put(transferred);
        const recurrenceHandled = type === 'task' && (row as SyncEntities['task']).status === 'completed' &&
          locallyCompletedRepeats.has(row.id) ? true : undefined;
        const patch = { op: 'upsert' as const, payload: normalizePayload(type, transferred), status: 'pending' as const,
          retryCount: 0, baseVersion: existing?.version || null, recurrenceHandled } satisfies Partial<OutboxEntry>;
        if (queued?.queueId !== undefined && existing?.version === 0) {
          await target.outbox.update(queued.queueId, patch);
        } else {
          await target.outbox.add({ ...patch, clientMutationId: !queued && localEntry?.clientMutationId || crypto.randomUUID(),
            entityType: type, entityId: id, createdAt: localEntry?.createdAt ?? row.createdAt });
        }
      }
    }
    for (const upload of backup.taskAttachmentUploads?.filter((entry) => matchesWorkspace(entry, workspace)) ?? []) {
      const task = await target.tasks.get(upload.taskId);
      const existing = await target.taskAttachmentUploads.get(upload.id);
      if (task && !task.deletedAt && !existing) {
        const { offlineWorkspace, ...fields } = upload;
        await target.taskAttachmentUploads.put({ ...fields, userId, uploaded: undefined, error: undefined });
      }
    }
  });
  // Mark copied guest rows after the account transaction succeeds. A later
  // account can still receive newly-created unowned rows, while these rows
  // remain ineligible for a second account merge.
  await source.transaction('rw', [...Object.values(source.entityTables), source.taskAttachmentUploads, source.syncMeta], async () => {
    for (const type of types) {
      const candidates = (backup.entities[type] as OwnedRow[] | undefined)?.filter((row) =>
        row.version === 0 && !row.deletedAt && matchesWorkspace(row, workspace)) ?? [];
      const table = source.entityTable(type);
      for (const row of candidates) {
        const current = await table.get(row.id);
        if (current?.version === 0 && current.updatedAt === row.updatedAt && matchesWorkspace(current as OwnedRow, workspace)) {
          await table.update(row.id, { version: 1 });
        }
      }
    }
    for (const upload of backup.taskAttachmentUploads?.filter((entry) => matchesWorkspace(entry, workspace)) ?? []) {
      const current = await source.taskAttachmentUploads.get(upload.id);
      if (current && !current.offlineWorkspace) {
        await source.taskAttachmentUploads.update(upload.id, { offlineWorkspace: workspace });
      }
    }
    await source.syncMeta.put(marker);
  });
  return true;
}
