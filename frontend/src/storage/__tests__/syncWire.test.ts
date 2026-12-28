import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SyncEntities, SyncEntityType } from '../../types/domain';
import {
  decodeEntity,
  decodePushResult,
  decodeSyncChange,
  encodeEntity,
  toDomainEntityType,
  toWireEntityType,
  wireEntityTypes,
  wireFields,
  withTaskWireDefaults,
} from '../syncWire';

const baseMeta = {
  id: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000099',
  version: 2,
  createdAt: '2026-06-15T10:00:00Z',
  updatedAt: '2026-06-15T12:00:00Z',
  deletedAt: null,
};

const sampleEntities: SyncEntities = {
  userProfile: {
    id: baseMeta.userId,
    version: 1,
    createdAt: baseMeta.createdAt,
    updatedAt: baseMeta.updatedAt,
    deletedAt: null,
    phoneE164: '+15551234567',
    nickname: 'Alex',
    bio: 'DailyOS user',
    avatarFileId: '00000000-0000-4000-8000-000000000050',
  },
  userPreferences: {
    ...baseMeta,
    theme: 'dark',
    weekViewOpacity: 0.85,
    weekColorMode: 'tag',
    defaultPomodoroMin: 25,
    sleepModeEnabled: false,
    defaultShortBreakMin: 5,
    defaultLongBreakMin: 15,
    defaultLongBreakEvery: 4,
  },
  project: {
    ...baseMeta,
    name: 'Work',
    parentId: null,
    colorHex: '#5E8BC7',
    icon: 'folder',
    sortOrder: 1,
    isFolder: false,
  },
  tag: {
    ...baseMeta,
    name: 'Urgent',
    colorHex: '#E5484D',
    opacity: 0.9,
    sortOrder: 1,
  },
  task: {
    ...baseMeta,
    projectId: '00000000-0000-4000-8000-000000000010',
    title: 'Write contract tests',
    content: 'Cover all 12 entities',
    priority: 2,
    status: 'todo',
    isAllDay: false,
    isPinned: true,
    startAt: '2026-06-15T09:00:00Z',
    endAt: '2026-06-15T10:00:00Z',
    dueAt: '2026-06-15T18:00:00Z',
    completedAt: null,
    timezone: 'UTC',
    rrule: { freq: 'daily' },
    tagIds: ['00000000-0000-4000-8000-000000000020'],
    reminderOffsets: [15],
    sortOrder: 1,
  },
  subtask: {
    ...baseMeta,
    taskId: '00000000-0000-4000-8000-000000000001',
    title: 'Subtask A',
    isCompleted: false,
    sortOrder: 0,
  },
  taskComment: {
    ...baseMeta,
    taskId: '00000000-0000-4000-8000-000000000001',
    content: 'Comment text',
    kind: 'comment',
  },
  attachment: {
    ...baseMeta,
    taskId: '00000000-0000-4000-8000-000000000001',
    filename: 'doc.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    sha256: 'a'.repeat(64),
  },
  smartFilter: {
    ...baseMeta,
    name: 'Focus',
    icon: 'filter',
    colorHex: '#2DBE60',
    query: { priority: 3 },
    sortOrder: 1,
  },
  focusSession: {
    ...baseMeta,
    taskId: '00000000-0000-4000-8000-000000000001',
    mode: 'pomodoro',
    status: 'running',
    plannedMinutes: 25,
    actualSeconds: 300,
    note: 'Deep work',
    startedAt: '2026-06-15T10:00:00Z',
    endedAt: null,
  },
  habit: {
    ...baseMeta,
    name: 'Read',
    icon: 'book',
    colorHex: '#5E8BC7',
    frequency: { type: 'daily' },
    targetCount: 1,
    reminderTime: '08:30:00',
    sortOrder: 1,
    archivedAt: null,
  },
  habitCheckin: {
    ...baseMeta,
    habitId: '00000000-0000-4000-8000-000000000030',
    checkinDate: '2026-06-15',
    timezone: 'UTC',
    count: 1,
    note: 'Done',
  },
};

describe('syncWire typed codecs', () => {
  it.each(Object.keys(sampleEntities) as SyncEntityType[])(
    'round-trips %s through encodeEntity and decodeEntity',
    (entityType) => {
      const entity = sampleEntities[entityType];
      const wire = encodeEntity(entityType, entity);
      const decoded = decodeEntity(entityType, wire);
      expect(decoded).toEqual(entity);
    },
  );

  it('encodes task wire keys with expected v1 snake_case and _json suffixes', () => {
    const wire = encodeEntity('task', sampleEntities.task);
    expect(wire.tag_ids_json).toEqual(sampleEntities.task.tagIds);
    expect(wire.reminder_offsets_json).toEqual(sampleEntities.task.reminderOffsets);
    expect(wire.rrule_json).toEqual(sampleEntities.task.rrule);
    expect(wire.is_all_day).toBe(false);
    expect(wire.is_pinned).toBe(true);
    expect(wireFields.tagIds).toBe('tag_ids_json');
  });

  it('decodes sync changes and push results with typed envelopes', () => {
    const rawChange = {
      seq: 7,
      entity_type: 'task_comment',
      entity_id: sampleEntities.taskComment.id,
      op: 'upsert',
      payload: encodeEntity('taskComment', sampleEntities.taskComment),
    };
    const change = decodeSyncChange(rawChange);
    expect(change.seq).toBe(7);
    expect(change.entityType).toBe('taskComment');
    expect(change.op).toBe('upsert');
    if (change.op === 'upsert') {
      expect(change.payload).toEqual(sampleEntities.taskComment);
    }

    const pushResult = decodePushResult(
      {
        client_mutation_id: 'mut-1',
        status: 'applied',
        version: 2,
        entity: encodeEntity('habit', sampleEntities.habit),
      },
      'habit',
    );
    expect(pushResult.clientMutationId).toBe('mut-1');
    expect(pushResult.change?.entityType).toBe('habit');
    expect(pushResult.change?.op).toBe('upsert');
  });

  it('normalizes SQLite naive UTC timestamps and default isPinned in withTaskWireDefaults', () => {
    const normalized = withTaskWireDefaults('task', {
      id: 't1',
      startAt: '2026-06-15 09:00:00',
      dueAt: '2026-06-15T18:00:00',
      endAt: null,
      completedAt: null,
    });
    expect(normalized).toMatchObject({
      isPinned: false,
      startAt: '2026-06-15T09:00:00Z',
      dueAt: '2026-06-15T18:00:00Z',
    });
  });

  it('matches backend ENTITY_MODELS in backend/app/services/sync_engine.py', () => {
    const backendPath = path.resolve(process.cwd(), '../backend/app/services/sync_engine.py');
    const backendSrc = fs.readFileSync(backendPath, 'utf8');
    const match = backendSrc.match(/ENTITY_MODELS:\s*dict\[str,\s*type\[models\.SyncEntity\]\]\s*=\s*\{([\s\S]*?)\}/);
    expect(match).toBeTruthy();

    const keys = [...match![1]!.matchAll(/"([a-z_]+)"\s*:/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThanOrEqual(10);

    for (const key of keys) {
      const domainType = toDomainEntityType(key);
      expect(domainType).toBeDefined();
      expect(Object.hasOwn(sampleEntities, domainType!)).toBe(true);
      expect(toWireEntityType(domainType!)).toBe(key.replace(/s$/, ''));
    }

    expect(wireEntityTypes.userProfile).toBe('user_profile');
    expect(wireEntityTypes.userPreferences).toBe('user_preference');
  });
});
