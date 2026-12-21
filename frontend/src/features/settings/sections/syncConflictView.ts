import type { MessageKey } from '../../../i18n';
import type { SyncConflictItem } from '../../../storage/syncEngine';
import type { SyncEntityType } from '../../../types/domain';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export interface ConflictFieldDiff {
  key: string;
  label: string;
  localValue: string;
  serverValue: string;
}

const ENTITY_TYPE_KEYS: Record<SyncEntityType, MessageKey> = {
  task: 'settings.sync.conflicts.entity.task',
  subtask: 'settings.sync.conflicts.entity.subtask',
  project: 'settings.sync.conflicts.entity.project',
  tag: 'settings.sync.conflicts.entity.tag',
  habit: 'settings.sync.conflicts.entity.habit',
  habitCheckin: 'settings.sync.conflicts.entity.habitCheckin',
  focusSession: 'settings.sync.conflicts.entity.focusSession',
  smartFilter: 'settings.sync.conflicts.entity.smartFilter',
  taskComment: 'settings.sync.conflicts.entity.taskComment',
  attachment: 'settings.sync.conflicts.entity.attachment',
  userProfile: 'settings.sync.conflicts.entity.userProfile',
  userPreferences: 'settings.sync.conflicts.entity.userPreferences',
};

const FIELD_LABEL_KEYS: Record<string, MessageKey> = {
  title: 'settings.sync.conflicts.field.title',
  name: 'settings.sync.conflicts.field.name',
  content: 'settings.sync.conflicts.field.content',
  note: 'settings.sync.conflicts.field.note',
  dueAt: 'settings.sync.conflicts.field.dueAt',
  startAt: 'settings.sync.conflicts.field.startAt',
  endAt: 'settings.sync.conflicts.field.endAt',
  status: 'settings.sync.conflicts.field.status',
  priority: 'settings.sync.conflicts.field.priority',
  isAllDay: 'settings.sync.conflicts.field.isAllDay',
  isCompleted: 'settings.sync.conflicts.field.isCompleted',
  colorHex: 'settings.sync.conflicts.field.colorHex',
  targetCount: 'settings.sync.conflicts.field.targetCount',
  reminderTime: 'settings.sync.conflicts.field.reminderTime',
  checkinDate: 'settings.sync.conflicts.field.checkinDate',
  count: 'settings.sync.conflicts.field.count',
  mode: 'settings.sync.conflicts.field.mode',
  plannedMinutes: 'settings.sync.conflicts.field.plannedMinutes',
  actualSeconds: 'settings.sync.conflicts.field.actualSeconds',
  filename: 'settings.sync.conflicts.field.filename',
  nickname: 'settings.sync.conflicts.field.nickname',
  bio: 'settings.sync.conflicts.field.bio',
};

const COMPARED_FIELDS = Object.keys(FIELD_LABEL_KEYS);
const DATE_FIELDS = new Set(['dueAt', 'startAt', 'endAt']);

export function conflictEntityLabel(entityType: SyncEntityType, t: Translate): string {
  return t(ENTITY_TYPE_KEYS[entityType] ?? 'settings.sync.conflicts.entity.task');
}

export function conflictReasonLabel(conflict: SyncConflictItem, t: Translate): string {
  const reason = conflict.reason;
  if (reason === 'deleted') return t('settings.sync.conflicts.reason.deleted');
  if (reason === 'version_mismatch') return t('settings.sync.conflicts.reason.versionMismatch');
  if (reason === 'missing') return t('settings.sync.conflicts.reason.missing');
  if (reason === 'focus_already_active') return t('settings.sync.conflicts.reason.focusAlreadyActive');
  if (reason === 'habit_already_checked_in') return t('settings.sync.conflicts.reason.habitAlreadyCheckedIn');
  if (reason === 'not_found') return t('settings.sync.conflicts.reason.notFound');
  if (reason === 'mutation_id_conflict') return t('settings.sync.conflicts.reason.mutationIdConflict');
  if (reason === 'invalid_entity' || reason === 'invalid_op' || reason === 'invalid_payload' || reason === 'invalid_task_status') {
    return t('settings.sync.conflicts.reason.invalid');
  }
  if (conflict.status === 'conflict') return t('settings.sync.conflicts.reason.versionMismatch');
  return t('settings.sync.conflicts.reason.generic');
}

function readTitleFromRecord(record: Record<string, unknown> | null | undefined): string | null {
  if (!record) return null;
  for (const key of ['title', 'name', 'filename', 'nickname', 'content', 'note', 'checkinDate']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      const trimmed = value.trim();
      return trimmed.length > 72 ? `${trimmed.slice(0, 71)}…` : trimmed;
    }
  }
  return null;
}

export function conflictItemTitle(conflict: SyncConflictItem, t: Translate): string {
  const localRecord = conflict.localEntity as Record<string, unknown> | undefined;
  const fromLocal = readTitleFromRecord(localRecord);
  if (fromLocal) return fromLocal;

  for (let index = conflict.entries.length - 1; index >= 0; index -= 1) {
    const fromPayload = readTitleFromRecord(conflict.entries[index]?.payload as Record<string, unknown> | null);
    if (fromPayload) return fromPayload;
  }

  if (conflict.remoteChange?.op === 'upsert') {
    const fromRemote = readTitleFromRecord(conflict.remoteChange.payload as unknown as Record<string, unknown>);
    if (fromRemote) return fromRemote;
  }

  return t('settings.sync.conflicts.untitled', { type: conflictEntityLabel(conflict.entityType, t) });
}

export function formatConflictTimestamp(iso: string | null | undefined, intlLocale: string, t: Translate, nowMs = Date.now()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Math.max(0, nowMs - date.getTime());
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return t('settings.sync.conflicts.time.justNow');
  if (minutes < 60) return t('settings.sync.conflicts.time.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('settings.sync.conflicts.time.hoursAgo', { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('settings.sync.conflicts.time.daysAgo', { count: days });
  return new Intl.DateTimeFormat(intlLocale, { month: 'short', day: 'numeric' }).format(date);
}

function formatFieldValue(field: string, value: unknown, intlLocale: string, t: Translate): string {
  if (value === null || value === undefined || value === '') {
    return t('settings.sync.conflicts.emptyValue');
  }
  if (typeof value === 'boolean') {
    return t(value ? 'settings.sync.conflicts.bool.yes' : 'settings.sync.conflicts.bool.no');
  }
  if (DATE_FIELDS.has(field) && typeof value === 'string') {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      const hasTime = /T(?!00:00:00)/.test(value);
      return new Intl.DateTimeFormat(intlLocale, hasTime
        ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { month: 'short', day: 'numeric' }).format(date);
    }
  }
  if (field === 'actualSeconds' && typeof value === 'number') {
    const mins = Math.round(value / 60);
    return `${mins} min`;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value);
    return text.length > 120 ? `${text.slice(0, 119)}…` : text;
  }
  return JSON.stringify(value);
}

function mergedLocalRecord(conflict: SyncConflictItem): { record: Record<string, unknown>; deleted: boolean } {
  const base: Record<string, unknown> = conflict.localEntity
    ? { ...(conflict.localEntity as unknown as Record<string, unknown>) }
    : {};
  let deleted = Boolean(conflict.localEntity?.deletedAt);
  for (const entry of conflict.entries) {
    if (entry.op === 'delete') {
      deleted = true;
    } else if (entry.payload) {
      deleted = false;
      Object.assign(base, entry.payload);
    }
  }
  return { record: base, deleted };
}

export function buildConflictDiffs(conflict: SyncConflictItem, intlLocale: string, t: Translate): {
  fields: ConflictFieldDiff[];
  localUpdatedAt?: string;
  serverUpdatedAt?: string;
} {
  const { record: localRecord, deleted: localDeleted } = mergedLocalRecord(conflict);
  const remoteChange = conflict.remoteChange;
  const serverDeleted = conflict.reason === 'deleted'
    || remoteChange?.op === 'delete'
    || Boolean(remoteChange?.op === 'upsert' && remoteChange.payload.deletedAt);
  const serverRecord = remoteChange?.op === 'upsert'
    ? (remoteChange.payload as unknown as Record<string, unknown>)
    : null;

  const localUpdatedAt = typeof localRecord.updatedAt === 'string'
    ? localRecord.updatedAt
    : conflict.entries[conflict.entries.length - 1]?.createdAt;
  const serverUpdatedAt = remoteChange?.op === 'upsert'
    ? remoteChange.payload.updatedAt
    : remoteChange?.op === 'delete'
      ? remoteChange.deletedAt
      : undefined;

  const fields: ConflictFieldDiff[] = [];

  if (localDeleted || serverDeleted) {
    fields.push({
      key: 'state',
      label: t('settings.sync.conflicts.field.state'),
      localValue: localDeleted
        ? t('settings.sync.conflicts.deletedLocally')
        : (readTitleFromRecord(localRecord) ?? t('settings.sync.conflicts.noFieldDiff')),
      serverValue: serverDeleted
        ? t('settings.sync.conflicts.deletedOnServer')
        : (readTitleFromRecord(serverRecord) ?? t('settings.sync.conflicts.serverUnavailable')),
    });
  }

  const touchedKeys = new Set<string>();
  for (const entry of conflict.entries) {
    if (entry.payload) {
      for (const key of Object.keys(entry.payload)) touchedKeys.add(key);
    }
  }

  for (const key of COMPARED_FIELDS) {
    const labelKey = FIELD_LABEL_KEYS[key];
    if (!labelKey) continue;
    const localRaw = localRecord[key];
    const serverRaw = serverRecord ? serverRecord[key] : undefined;
    if (serverRecord && !serverDeleted) {
      if (JSON.stringify(localRaw ?? null) === JSON.stringify(serverRaw ?? null)) continue;
      fields.push({
        key,
        label: t(labelKey),
        localValue: formatFieldValue(key, localRaw, intlLocale, t),
        serverValue: formatFieldValue(key, serverRaw, intlLocale, t),
      });
    } else if (touchedKeys.has(key) && localRaw !== undefined) {
      fields.push({
        key,
        label: t(labelKey),
        localValue: formatFieldValue(key, localRaw, intlLocale, t),
        serverValue: serverDeleted
          ? t('settings.sync.conflicts.deletedOnServer')
          : t('settings.sync.conflicts.serverUnavailable'),
      });
    }
  }

  if (fields.length === 0) {
    fields.push({
      key: 'state',
      label: t('settings.sync.conflicts.field.state'),
      localValue: t('settings.sync.conflicts.noFieldDiff'),
      serverValue: serverDeleted
        ? t('settings.sync.conflicts.deletedOnServer')
        : t('settings.sync.conflicts.serverUnavailable'),
    });
  }

  return { fields: fields.slice(0, 5), localUpdatedAt, serverUpdatedAt };
}
