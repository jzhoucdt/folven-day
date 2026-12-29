import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DailyOSDB } from '../../../storage/db';
import type { Task } from '../../../types/domain';

const mocks = vi.hoisted(() => ({
  db: undefined as unknown as DailyOSDB,
  notify: vi.fn(),
  acceptRemoteConflict: vi.fn(async () => undefined),
  keepLocalConflict: vi.fn(async () => 'new-mutation-id'),
  dismissConflict: vi.fn(async () => undefined),
  resolveAllConflicts: vi.fn(async () => 2),
  pushOutbox: vi.fn(async () => undefined),
}));

vi.mock('../../../storage/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../storage/db')>();
  return { ...actual, getDb: () => mocks.db };
});

vi.mock('../../../runtime', () => ({
  getSyncEngine: () => ({
    acceptRemoteConflict: mocks.acceptRemoteConflict,
    keepLocalConflict: mocks.keepLocalConflict,
    dismissConflict: mocks.dismissConflict,
    resolveAllConflicts: mocks.resolveAllConflicts,
    pushOutbox: mocks.pushOutbox,
  }),
}));

vi.mock('../../../i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

import { SyncConflictsPanel } from './SyncConflictsPanel';

function taskRecord(id: string, title: string, version = 2): Task {
  return {
    id,
    userId: 'user-1',
    projectId: null,
    title,
    content: null,
    priority: 1,
    status: 'todo',
    isAllDay: false,
    startAt: null,
    endAt: null,
    dueAt: '2026-12-30T00:00:00Z',
    completedAt: null,
    timezone: null,
    rrule: null,
    tagIds: [],
    reminderOffsets: [],
    sortOrder: 0,
    version,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    deletedAt: null,
  };
}

describe('SyncConflictsPanel', () => {
  beforeEach(() => {
    mocks.db = new DailyOSDB(`DailyOSDB-conflicts-ui-${Math.random().toString(36).slice(2)}`);
    mocks.notify.mockReset();
    mocks.acceptRemoteConflict.mockReset().mockResolvedValue(undefined);
    mocks.keepLocalConflict.mockReset().mockResolvedValue('new-mutation-id');
    mocks.dismissConflict.mockReset().mockResolvedValue(undefined);
    mocks.resolveAllConflicts.mockReset().mockResolvedValue(2);
    mocks.pushOutbox.mockReset().mockResolvedValue(undefined);
  });

  afterEach(async () => {
    cleanup();
    await mocks.db.delete();
  });

  it('renders entity details, conflict reason, local vs server summary, and handles Keep mine / Use server', async () => {
    const localTask = taskRecord('task-1', 'Local task title', 2);
    const serverTask = taskRecord('task-1', 'Server task title', 4);
    await mocks.db.tasks.put(localTask);
    await mocks.db.outbox.bulkAdd([
      {
        clientMutationId: 'mut-1',
        entityType: 'task',
        entityId: 'task-1',
        op: 'upsert',
        baseVersion: 2,
        payload: { title: 'Local task title' },
        createdAt: '2026-12-01T01:00:00Z',
        status: 'conflict',
        conflictVersion: 4,
        conflictReason: 'version_mismatch',
        remoteChange: { entityType: 'task', entityId: 'task-1', op: 'upsert', payload: serverTask },
        retryCount: 0,
      },
      {
        clientMutationId: 'mut-2',
        entityType: 'task',
        entityId: 'task-1',
        op: 'upsert',
        baseVersion: 2,
        payload: { priority: 2 },
        createdAt: '2026-12-01T02:00:00Z',
        status: 'pending',
        retryCount: 0,
      },
    ]);

    render(<SyncConflictsPanel notify={mocks.notify} />);

    expect(await screen.findByText('settings.sync.conflicts.title')).toBeTruthy();
    expect(screen.getByText('settings.sync.conflicts.entity.task')).toBeTruthy();
    expect(screen.getByText('settings.sync.conflicts.reason.versionMismatch')).toBeTruthy();
    expect(screen.getByText('Local task title')).toBeTruthy();
    expect(screen.getByText(/Server task title/)).toBeTruthy();
    expect(screen.getByText('settings.sync.conflicts.queuedEdits:{"count":1}')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.conflicts.keepLocal' }));
    await waitFor(() => expect(mocks.keepLocalConflict).toHaveBeenCalledWith({ entityType: 'task', entityId: 'task-1' }));
    expect(mocks.pushOutbox).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith('settings.sync.conflicts.resolvedOne');

    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.conflicts.useRemote' }));
    await waitFor(() => expect(mocks.acceptRemoteConflict).toHaveBeenCalledWith({ entityType: 'task', entityId: 'task-1' }));
  });

  it('offers Restore local copy / Accept deletion for deleted conflicts and Dismiss for not_found failures', async () => {
    const localTask = taskRecord('task-del', 'Edited locally', 3);
    await mocks.db.tasks.put(localTask);
    await mocks.db.outbox.bulkAdd([
      {
        clientMutationId: 'mut-del',
        entityType: 'task',
        entityId: 'task-del',
        op: 'upsert',
        baseVersion: 3,
        payload: { title: 'Edited locally' },
        createdAt: '2026-12-01T01:00:00Z',
        status: 'conflict',
        conflictVersion: 4,
        conflictReason: 'deleted',
        remoteChange: {
          entityType: 'task',
          entityId: 'task-del',
          op: 'upsert',
          payload: { ...localTask, version: 4, deletedAt: '2026-12-01T00:30:00Z' },
        },
        retryCount: 0,
      },
      {
        clientMutationId: 'mut-nf',
        entityType: 'tag',
        entityId: 'tag-nf',
        op: 'delete',
        baseVersion: 1,
        payload: null,
        createdAt: '2026-12-01T01:00:00Z',
        status: 'failed',
        conflictReason: 'not_found',
        retryCount: 0,
      },
    ]);

    render(<SyncConflictsPanel notify={mocks.notify} />);

    expect(await screen.findByRole('button', { name: 'settings.sync.conflicts.restoreLocal' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'settings.sync.conflicts.acceptDeletion' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'settings.sync.conflicts.dismiss' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'settings.sync.conflicts.keepAllLocal' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'settings.sync.conflicts.useAllRemote' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.conflicts.dismiss' }));
    await waitFor(() => expect(mocks.dismissConflict).toHaveBeenCalledWith({ entityType: 'tag', entityId: 'tag-nf' }));

    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.conflicts.useAllRemote' }));
    await waitFor(() => expect(mocks.resolveAllConflicts).toHaveBeenCalledWith('remote'));
  });

  it('shows empty state when focused directly with no conflicts', async () => {
    render(<SyncConflictsPanel notify={mocks.notify} focusOnMount />);
    expect(await screen.findByText('settings.sync.conflicts.empty')).toBeTruthy();
  });
});
