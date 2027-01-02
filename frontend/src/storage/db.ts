import Dexie, { type Table } from 'dexie';
import { isDemoMode } from '../demo/demoMode';
import { apiClient } from '../lib/apiClient';
import type {
  Attachment,
  FocusSession,
  Habit,
  HabitCheckin,
  Project,
  SmartFilter,
  Subtask,
  SyncChange,
  SyncEntities,
  SyncEntityType,
  SyncMutation,
  Tag,
  Task,
  TaskComment,
  UserPreferences,
  UserProfile,
} from '../types/domain';

export interface OutboxEntry extends SyncMutation {
  queueId?: number;
  status: 'pending' | 'conflict' | 'failed';
  retryCount: number;
  conflictVersion?: number;
  conflictReason?: string;
  remoteChange?: SyncChange;
  error?: string;
  recurrenceHandled?: true;
  restore?: true;
}

export interface SyncMeta {
  id: 'sync' | 'demo' | 'local-merge';
  lastSeq: number;
  demoGeneration?: string;
  mergeTarget?: string;
}

export interface TaskAttachmentUpload {
  id: string;
  userId: string;
  taskId: string;
  file: Blob;
  filename: string;
  createdAt: string;
  uploaded?: Attachment | Pick<Attachment, 'id' | 'filename' | 'mimeType' | 'sizeBytes' | 'sha256'>;
  error?: string;
  offlineWorkspace?: string;
}

type SyncEntityTables = { [T in SyncEntityType]: Table<SyncEntities[T], string> };

export type DatabaseNoticeKind = 'blocked' | 'quota';

export interface DatabaseNotice {
  kind: DatabaseNoticeKind;
  databaseName: string;
}

const databaseNoticeListeners = new Set<() => void>();
let activeDatabaseNotice: DatabaseNotice | null = null;

export function getDatabaseNotice(): DatabaseNotice | null {
  return activeDatabaseNotice;
}

export function subscribeDatabaseNotice(listener: () => void): () => void {
  databaseNoticeListeners.add(listener);
  return () => { databaseNoticeListeners.delete(listener); };
}

export function publishDatabaseNotice(notice: DatabaseNotice): void {
  if (
    activeDatabaseNotice?.kind === notice.kind &&
    activeDatabaseNotice.databaseName === notice.databaseName
  ) {
    return;
  }
  activeDatabaseNotice = notice;
  for (const listener of databaseNoticeListeners) listener();
}

export function clearDatabaseNotice(): void {
  if (activeDatabaseNotice === null) return;
  activeDatabaseNotice = null;
  for (const listener of databaseNoticeListeners) listener();
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { name?: unknown; code?: unknown; inner?: unknown };
  if (
    record.name === 'QuotaExceededError' ||
    record.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    record.code === 22 ||
    record.code === 1014
  ) {
    return true;
  }
  return record.inner !== undefined && record.inner !== error && isQuotaExceededError(record.inner);
}

export class DailyOSDB extends Dexie {
  declare userProfiles: Table<UserProfile, string>;
  declare userPreferences: Table<UserPreferences, string>;
  declare projects: Table<Project, string>;
  declare tags: Table<Tag, string>;
  declare tasks: Table<Task, string>;
  declare subtasks: Table<Subtask, string>;
  declare taskComments: Table<TaskComment, string>;
  declare attachments: Table<Attachment, string>;
  declare taskAttachmentUploads: Table<TaskAttachmentUpload, string>;
  declare smartFilters: Table<SmartFilter, string>;
  declare focusSessions: Table<FocusSession, string>;
  declare habits: Table<Habit, string>;
  declare habitCheckins: Table<HabitCheckin, string>;
  declare outbox: Table<OutboxEntry, number>;
  declare syncMeta: Table<SyncMeta, SyncMeta['id']>;

  readonly entityTables: SyncEntityTables;

  constructor(name = 'DailyOSDB') {
    super(name);

    this.version(1).stores({
      userProfiles: 'id',
      userPreferences: 'id, userId',
      projects: 'id, parentId, sortOrder',
      tags: 'id, name',
      tasks: 'id, projectId, status, startAt, endAt, dueAt, *tagIds',
      subtasks: 'id, taskId, [taskId+sortOrder]',
      taskComments: 'id, taskId, [taskId+createdAt]',
      attachments: 'id, taskId',
      smartFilters: 'id, sortOrder',
      focusSessions: 'id, taskId, startedAt',
      habits: 'id, sortOrder',
      habitCheckins: 'id, habitId, checkinDate, [habitId+checkinDate]',
      outbox: '++queueId, &clientMutationId, status, createdAt, [entityType+entityId]',
      syncMeta: 'id',
    });

    this.version(2).stores({ taskAttachmentUploads: 'id, userId, taskId, [userId+taskId]' });
    this.version(3).stores({
      tasks: 'id, userId, projectId, status, startAt, endAt, dueAt, *tagIds',
      focusSessions: 'id, userId, taskId, startedAt',
    });

    this.on('blocked', () => {
      console.warn(`DailyOS database upgrade blocked for ${this.name}; close other open tabs and reload.`);
      publishDatabaseNotice({ kind: 'blocked', databaseName: this.name });
    });

    this.use({
      stack: 'dbcore',
      name: 'DailyOSQuotaGuard',
      create: (downlevelDatabase) => ({
        ...downlevelDatabase,
        table: (tableName) => {
          const downlevelTable = downlevelDatabase.table(tableName);
          return {
            ...downlevelTable,
            mutate: (req) => downlevelTable.mutate(req).catch((error: unknown) => {
              this.reportStorageError(error);
              throw error;
            }),
          };
        },
      }),
    });

    this.entityTables = {
      userProfile: this.userProfiles,
      userPreferences: this.userPreferences,
      project: this.projects,
      tag: this.tags,
      task: this.tasks,
      subtask: this.subtasks,
      taskComment: this.taskComments,
      attachment: this.attachments,
      smartFilter: this.smartFilters,
      focusSession: this.focusSessions,
      habit: this.habits,
      habitCheckin: this.habitCheckins,
    };
  }

  reportStorageError(error: unknown): boolean {
    if (!isQuotaExceededError(error)) return false;
    console.warn(`DailyOS storage quota exceeded for ${this.name}.`, error);
    publishDatabaseNotice({ kind: 'quota', databaseName: this.name });
    return true;
  }

  entityTable<T extends SyncEntityType>(entityType: T): Table<SyncEntities[T], string> {
    return this.entityTables[entityType] as Table<SyncEntities[T], string>;
  }
}

export function workspaceDatabaseName(key: string): string {
  if (isDemoMode()) return 'DailyOSDB:demo';
  return key ? 'DailyOSDB:' + encodeURIComponent(key) : 'DailyOSDB:signed-out';
}

export const localWorkspaceDb = new DailyOSDB(workspaceDatabaseName(''));
let activeDb: DailyOSDB = localWorkspaceDb;
let previousAccountDb: DailyOSDB | undefined;

export function syncWorkspaceDatabase(): DailyOSDB {
  const name = workspaceDatabaseName(apiClient.getWorkspaceKey());
  if (activeDb.name === name) return activeDb;
  if (activeDb !== localWorkspaceDb) previousAccountDb = activeDb;
  activeDb = name === localWorkspaceDb.name ? localWorkspaceDb : new DailyOSDB(name);
  return activeDb;
}

export function getDb(): DailyOSDB {
  return syncWorkspaceDatabase();
}

export function getPreviousAccountDb(): DailyOSDB | undefined {
  syncWorkspaceDatabase();
  return previousAccountDb;
}
