// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../../i18n';
import type { SyncConflictItem } from '../../../storage/syncEngine';
import type { Task } from '../../../types/domain';

const mocks = vi.hoisted(() => ({
  conflicts: [] as SyncConflictItem[],
  listSyncConflicts: vi.fn(),
  keepLocalConflict: vi.fn(),
  useServerVersion: vi.fn(),
  resolveAllConflicts: vi.fn(),
  pushOutbox: vi.fn(),
  pullDelta: vi.fn(),
}));

vi.mock('../../../runtime', () => ({
  apiClient: {
    getSyncMode: () => 'cloud',
    isNative: () => false,
    getUserId: () => 'user-1',
    getConfiguredBaseUrl: () => '',
    getOfficialBaseUrl: () => '',
    resolveUrl: (path: string) => new URL(path, 'https://cloud.example.com'),
  },
  syncEngine: {
    listSyncConflicts: () => mocks.listSyncConflicts(),
    keepLocalConflict: (...args: unknown[]) => mocks.keepLocalConflict(...args),
    useServerVersion: (...args: unknown[]) => mocks.useServerVersion(...args),
    resolveAllConflicts: (...args: unknown[]) => mocks.resolveAllConflicts(...args),
    pushOutbox: () => mocks.pushOutbox(),
    pullDelta: () => mocks.pullDelta(),
  },
}));

import { SyncServerSection } from './SyncServerSection';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    userId: 'user-1',
    projectId: null,
    title: 'Prepare Q4 roadmap deck',
    content: 'Added Q4 hiring milestones',
    priority: 1,
    status: 'todo',
    isAllDay: true,
    startAt: null,
    endAt: null,
    dueAt: '2026-12-24T00:00:00Z',
    completedAt: null,
    timezone: 'UTC',
    rrule: null,
    tagIds: [],
    reminderOffsets: [],
    sortOrder: 0,
    version: 3,
    createdAt: '2026-12-20T08:00:00Z',
    updatedAt: '2026-12-21T06:00:00Z',
    deletedAt: null,
    ...overrides,
  };
}

function makeConflict(overrides: Partial<SyncConflictItem> = {}): SyncConflictItem {
  const localTask = makeTask();
  const serverTask = makeTask({
    version: 4,
    dueAt: '2026-12-23T00:00:00Z',
    content: 'Finalized slide outline',
    updatedAt: '2026-12-21T05:50:00Z',
  });
  return {
    entityType: 'task',
    entityId: 'task-1',
    head: {
      queueId: 1,
      clientMutationId: 'mut-1',
      entityType: 'task',
      entityId: 'task-1',
      op: 'upsert',
      baseVersion: 3,
      payload: { dueAt: localTask.dueAt, content: localTask.content },
      createdAt: '2026-12-21T06:00:00Z',
      status: 'conflict',
      retryCount: 0,
      conflictVersion: 4,
      reason: 'version_mismatch',
      remoteChange: { entityType: 'task', entityId: 'task-1', op: 'upsert', payload: serverTask },
    },
    entries: [{
      queueId: 1,
      clientMutationId: 'mut-1',
      entityType: 'task',
      entityId: 'task-1',
      op: 'upsert',
      baseVersion: 3,
      payload: { dueAt: localTask.dueAt, content: localTask.content },
      createdAt: '2026-12-21T06:00:00Z',
      status: 'conflict',
      retryCount: 0,
      conflictVersion: 4,
      reason: 'version_mismatch',
      remoteChange: { entityType: 'task', entityId: 'task-1', op: 'upsert', payload: serverTask },
    }],
    localEntity: localTask,
    remoteChange: { entityType: 'task', entityId: 'task-1', op: 'upsert', payload: serverTask },
    status: 'conflict',
    reason: 'version_mismatch',
    conflictVersion: 4,
    canKeepLocal: true,
    updatedAt: '2026-12-21T06:00:00Z',
    ...overrides,
  };
}

describe('SyncServerSection conflict inbox', () => {
  let container: HTMLElement;
  let root: Root;
  const notify = vi.fn();

  const findButton = (label: string) =>
    [...container.querySelectorAll('button')].find((btn) => btn.textContent?.trim() === label);

  const click = async (element: Element | null | undefined) => {
    await act(async () => {
      element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  const renderSection = async () => {
    await act(async () => {
      root.render(<SyncServerSection notify={notify} user={{ id: 'user-1', email: 'alex@example.com', phone: null, nickname: 'Alex', username: 'alex', is_admin: false, is_active: true }} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('en-US');
    notify.mockReset();
    mocks.conflicts = [];
    mocks.listSyncConflicts.mockReset().mockImplementation(async () => mocks.conflicts);
    mocks.keepLocalConflict.mockReset().mockImplementation(async () => { mocks.conflicts = []; });
    mocks.useServerVersion.mockReset().mockImplementation(async () => { mocks.conflicts = []; });
    mocks.resolveAllConflicts.mockReset().mockImplementation(async () => {
      const count = mocks.conflicts.length;
      mocks.conflicts = [];
      return { resolved: count, skipped: 0 };
    });
    mocks.pushOutbox.mockReset().mockResolvedValue(undefined);
    mocks.pullDelta.mockReset().mockResolvedValue(undefined);

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('hides the Sync conflicts card when there are zero conflicts', async () => {
    mocks.conflicts = [];
    await renderSection();
    expect(container.querySelector('#sync-server-conflicts')).toBeNull();
  });

  it('renders plain-language conflict reasons, local vs server diffs, and resolves via Keep my changes', async () => {
    const secondTask = makeTask({ id: 'task-2', title: 'Weekly grocery list' });
    mocks.conflicts = [
      makeConflict(),
      makeConflict({
        entityId: 'task-2',
        localEntity: secondTask,
        reason: 'deleted',
        remoteChange: {
          entityType: 'task',
          entityId: 'task-2',
          op: 'upsert',
          payload: { ...secondTask, version: 5, deletedAt: '2026-12-21T05:00:00Z' },
        },
      }),
    ];

    await renderSection();

    const card = container.querySelector('#sync-server-conflicts');
    expect(card).toBeTruthy();
    expect(card?.textContent).toContain('Sync conflicts (2 items)');
    expect(card?.textContent).toContain('Prepare Q4 roadmap deck');
    expect(card?.textContent).toContain('Edited on another device');
    expect(card?.textContent).not.toContain('version_mismatch');
    expect(card?.textContent).toContain('Added Q4 hiring milestones');
    expect(card?.textContent).toContain('Finalized slide outline');
    expect(card?.textContent).toContain('Weekly grocery list');
    expect(card?.textContent).toContain('Deleted on another device');

    const keepBtn = findButton('Keep my changes');
    expect(keepBtn).toBeTruthy();
    await click(keepBtn);

    expect(mocks.keepLocalConflict).toHaveBeenCalledWith('task', 'task-1');
    expect(mocks.pushOutbox).toHaveBeenCalledTimes(1);
    expect(mocks.pullDelta).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Kept local changes and synced.');
    expect(container.querySelector('#sync-server-conflicts')).toBeNull();
  });

  it('offers only dismiss/server recovery for non-retryable failed items without raw codes', async () => {
    mocks.conflicts = [
      makeConflict({
        entityId: 'task-missing',
        status: 'failed',
        reason: 'not_found',
        remoteChange: undefined,
        canKeepLocal: false,
      }),
    ];

    await renderSection();

    const card = container.querySelector('#sync-server-conflicts');
    expect(card?.textContent).toContain('Item could not be found on the server');
    expect(card?.textContent).not.toContain('not_found');
    expect(findButton('Keep my changes')).toBeUndefined();
    expect(findButton('Keep all mine')).toBeUndefined();

    const dismissBtn = findButton('Dismiss & reload server');
    expect(dismissBtn).toBeTruthy();
    await click(dismissBtn);

    expect(mocks.useServerVersion).toHaveBeenCalledWith('task', 'task-missing');
    expect(mocks.pushOutbox).toHaveBeenCalledTimes(1);
    expect(mocks.pullDelta).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Restored server version and synced.');
  });

  it('requires confirmation before running bulk resolution', async () => {
    mocks.conflicts = [makeConflict(), makeConflict({ entityId: 'task-2', localEntity: makeTask({ id: 'task-2', title: 'Second task' }) })];
    await renderSection();

    await click(findButton('Use all server versions'));
    expect(mocks.resolveAllConflicts).not.toHaveBeenCalled();
    expect(container.textContent).toContain('A local safety backup will be saved first.');

    await click(findButton('Confirm'));
    expect(mocks.resolveAllConflicts).toHaveBeenCalledWith('use-server');
    expect(mocks.pushOutbox).toHaveBeenCalledTimes(1);
    expect(mocks.pullDelta).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Resolved 2 sync conflicts and synced.');
  });
});
