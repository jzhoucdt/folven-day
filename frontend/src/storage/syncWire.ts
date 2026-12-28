import type { SyncChange, SyncEntities, SyncEntityType } from '../types/domain';

export const wireFields = {
  tagIds: 'tag_ids_json',
  reminderOffsets: 'reminder_offsets_json',
  rrule: 'rrule_json',
  query: 'query_json',
  frequency: 'frequency_json',
  isAllDay: 'is_all_day',
  isCompleted: 'is_completed',
  isPinned: 'is_pinned',
  habitId: 'habit_id',
  checkinDate: 'checkin_date',
  taskId: 'task_id',
  userId: 'user_id',
  projectId: 'project_id',
  parentId: 'parent_id',
  colorHex: 'color_hex',
  sortOrder: 'sort_order',
  deletedAt: 'deleted_at',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  completedAt: 'completed_at',
  startAt: 'start_at',
  endAt: 'end_at',
  dueAt: 'due_at',
  isFolder: 'is_folder',
  targetCount: 'target_count',
  reminderTime: 'reminder_time',
  archivedAt: 'archived_at',
  actualSeconds: 'actual_seconds',
  plannedMinutes: 'planned_minutes',
  startedAt: 'started_at',
  endedAt: 'ended_at',
  mimeType: 'mime_type',
  sizeBytes: 'size_bytes',
  avatarFileId: 'avatar_file_id',
  phoneE164: 'phone_e164',
} as const satisfies Record<string, string>;

export const domainFields: Record<string, string> = Object.fromEntries(
  Object.entries(wireFields).map(([domain, wire]) => [wire, domain]),
);

export const wireEntityTypes = {
  taskComment: 'task_comment',
  habitCheckin: 'habit_checkin',
  focusSession: 'focus_session',
  smartFilter: 'smart_filter',
  userPreferences: 'user_preference',
  userProfile: 'user_profile',
} as const satisfies Partial<Record<SyncEntityType, string>>;

export const domainEntityTypes: Record<string, SyncEntityType> = Object.fromEntries(
  Object.entries(wireEntityTypes).map(([domain, wire]) => [wire, domain as SyncEntityType]),
);

const allEntityTypes: ReadonlySet<string> = new Set<SyncEntityType>([
  'userProfile',
  'userPreferences',
  'project',
  'tag',
  'task',
  'subtask',
  'taskComment',
  'attachment',
  'smartFilter',
  'focusSession',
  'habit',
  'habitCheckin',
]);

type CamelCaseKeys<T> = {
  [K in keyof T & string]: K extends Lowercase<K> ? never : K;
}[keyof T & string];

type RowMappedEntityType = Exclude<SyncEntityType, 'userPreferences'>;
type RequiredWireFieldKeys = CamelCaseKeys<SyncEntities[RowMappedEntityType]>;

// Compile-time guard: fails tsc if a new camelCase field is added to a row-mapped synced entity
// without adding its wire mapping to `wireFields`.
type AssertAllCamelCaseFieldsMapped = Exclude<RequiredWireFieldKeys, keyof typeof wireFields> extends never ? true : never;
const assertWireFieldsComplete: AssertAllCamelCaseFieldsMapped = true;
void assertWireFieldsComplete;

export type WireFieldMap = typeof wireFields;
export type WireKey<K extends string> = K extends keyof WireFieldMap ? WireFieldMap[K] : K;

export type WireEntity<T extends SyncEntityType> = {
  [K in keyof SyncEntities[T] as WireKey<K & string>]: SyncEntities[T][K];
};

export type WireEntityPatch<T extends SyncEntityType> = Partial<WireEntity<T>> & Record<string, unknown>;

export type SyncEntityPayloadInput<T extends SyncEntityType> = Partial<SyncEntities[T]> & {
  recurrenceHandled?: boolean;
  restore?: boolean;
};

export interface SyncPushResult {
  clientMutationId: string;
  status: 'applied' | 'duplicate' | 'conflict' | 'rejected' | 'retry';
  version?: number;
  change?: SyncChange;
  entity?: Record<string, unknown>;
  canonicalEntityId?: string;
  error?: string;
  reason?: string;
}

const toSnakeCase = (key: string): string => key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase());
const toCamelCase = (key: string): string => key.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());

function convertFields(value: unknown, fields: Record<string, string>, fallback: (key: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => convertFields(item, fields, fallback));
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    fields[key] ?? fallback(key),
    key === 'entity_type' && typeof item === 'string' ? domainEntityTypes[item] ?? item : convertFields(item, fields, fallback),
  ]));
}

export function toWireEntityType(entityType: SyncEntityType): string {
  return (wireEntityTypes as Record<string, string>)[entityType] ?? entityType;
}

export function toDomainEntityType(wireType: string): SyncEntityType | undefined {
  const singular = wireType.replace(/s$/, '');
  const mapped = domainEntityTypes[singular] ?? toCamelCase(singular);
  return allEntityTypes.has(mapped) ? (mapped as SyncEntityType) : undefined;
}

export function encodeWireRecord(value: Record<string, unknown>): Record<string, unknown> {
  return convertFields(value, wireFields, toSnakeCase) as Record<string, unknown>;
}

export function encodeEntity<T extends SyncEntityType>(
  _entityType: T,
  value: SyncEntityPayloadInput<T>,
): WireEntityPatch<T> {
  return convertFields(value, wireFields, toSnakeCase) as WireEntityPatch<T>;
}

export function decodeEntity<T extends SyncEntityType>(
  _entityType: T,
  value: Record<string, unknown>,
): SyncEntities[T] {
  return convertFields(value, domainFields, toCamelCase) as SyncEntities[T];
}

export function decodeEntityPayload<T extends SyncEntityType>(
  _entityType: T,
  value: Record<string, unknown>,
): SyncEntityPayloadInput<T> {
  return convertFields(value, domainFields, toCamelCase) as SyncEntityPayloadInput<T>;
}

export function decodeSyncChange(raw: Record<string, unknown>): SyncChange & { seq?: number } {
  return convertFields(raw, domainFields, toCamelCase) as SyncChange & { seq?: number };
}

export function decodePushResult(
  raw: Record<string, unknown>,
  fallbackEntityType?: SyncEntityType,
): SyncPushResult {
  const decoded = convertFields(raw, domainFields, toCamelCase) as SyncPushResult;
  if (decoded.change || !decoded.entity || typeof decoded.entity.id !== 'string' || !fallbackEntityType) {
    return decoded;
  }
  return {
    ...decoded,
    change: {
      entityType: fallbackEntityType,
      entityId: decoded.entity.id,
      op: 'upsert',
      payload: decoded.entity as unknown as SyncEntities[typeof fallbackEntityType],
    } as SyncChange,
  };
}

export function withTaskWireDefaults<T extends object>(entityType: string | undefined, row: T): T {
  if (entityType !== 'task') return row;
  const task = { isPinned: false, ...row } as T & Record<string, unknown>;
  // SQLite serializes UTC task timestamps without their offset. Keep calendar placement independent of the device zone.
  for (const field of ['startAt', 'endAt', 'dueAt', 'completedAt']) {
    const value = task[field];
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)) {
      (task as Record<string, unknown>)[field] = value.replace(' ', 'T') + 'Z';
    }
  }
  return task;
}
