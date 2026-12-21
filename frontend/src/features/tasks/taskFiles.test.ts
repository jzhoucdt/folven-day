import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/apiClient';
import { formatUserError } from '../../lib/formatUserError';
import type { DailyOSDB } from '../../storage/db';
import type { SyncEngine } from '../../storage/syncEngine';
import { startTaskAttachmentUploads } from './taskFiles';

describe('startTaskAttachmentUploads', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([402, 403, 413, 426])('stops retries after upload HTTP %i and stores a formatted detail', async (status) => {
    vi.useFakeTimers();
    const entry = { id: 'upload-1', userId: 'user-1', taskId: 'task-1', file: new Blob(['x']), filename: 'x.txt', createdAt: '2026-01-01' };
    const update = vi.fn(async () => 1);
    const request = vi.fn(async () => { throw new ApiError(status, { detail: 'Server upload detail.' }); });
    const reportHttpRestriction = vi.fn();
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => [entry] }) }),
        update,
      },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as import('../../lib/apiClient').ApiClient;
    const sync = { reportHttpRestriction } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(request).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('upload-1', { error: formatUserError(status, { detail: 'Server upload detail.' }) });
    expect(reportHttpRestriction).toHaveBeenCalledTimes([402, 403, 426].includes(status) ? 1 : 0);
    stop();
  });
});
