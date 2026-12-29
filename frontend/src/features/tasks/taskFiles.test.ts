import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import { ApiClient, ApiError } from '../../lib/apiClient';
import { formatUserError } from '../../lib/formatUserError';
import { DailyOSDB } from '../../storage/db';
import * as safetyBackup from '../../storage/safetyBackup';
import { SyncEngine } from '../../storage/syncEngine';
import type { Attachment, Task } from '../../types/domain';
import {
  retryTaskAttachmentUpload,
  startTaskAttachmentUploads,
  triggerTaskAttachmentUploads,
  uploadTaskAttachment,
} from './taskFiles';

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe('startTaskAttachmentUploads', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([402, 403, 426])('stops retries after upload HTTP %i and reports restriction', async (status) => {
    vi.useFakeTimers();
    const entry = { id: 'upload-1', userId: 'user-1', taskId: 'task-1', file: new Blob(['x']), filename: 'x.txt', createdAt: '2026-01-01' };
    const update = vi.fn(async () => 1);
    const request = vi.fn(async (path: string) => {
      if (path === '/files/presign') throw new ApiError(501, { detail: 'Not configured' });
      throw new ApiError(status, { detail: 'Server upload detail.' });
    });
    const reportHttpRestriction = vi.fn();
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => [entry] }) }),
        update,
      },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { reportHttpRestriction } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(request.mock.calls.map(([path]) => path)).toEqual(['/files/presign', '/files/upload']);
    expect(update).toHaveBeenCalledWith('upload-1', { error: formatUserError(status, { detail: 'Server upload detail.' }) });
    expect(reportHttpRestriction).toHaveBeenCalledTimes(1);
    stop();
  });

  it('upserts uploaded attachments directly into db.attachments without calling refreshSnapshot', async () => {
    const entries = [1, 2, 3].map((index) => ({
      id: `upload-${index}`,
      userId: 'user-1',
      taskId: 'task-1',
      file: new Blob([`file-${index}`], { type: 'text/plain' }),
      filename: `doc-${index}.txt`,
      createdAt: `2026-01-0${index}T00:00:00Z`,
    }));
    const storedAttachments = new Map<string, Attachment>();
    const putAttachment = vi.fn(async (attachment: Attachment) => {
      storedAttachments.set(attachment.id, attachment);
      return 'ok';
    });
    const deleteUpload = vi.fn(async (_id: string) => undefined);
    const updateUpload = vi.fn(async () => 1);
    const pullDelta = vi.fn(async () => undefined);
    const refreshSnapshot = vi.fn(async () => undefined);
    let uploadIndex = 0;
    const request = vi.fn(async (path: string) => {
      if (path === '/files/presign') throw new ApiError(501, { detail: 'Not configured' });
      if (path === '/files/upload') {
        uploadIndex += 1;
        return {
          id: `att-${uploadIndex}`,
          user_id: 'user-1',
          task_id: 'task-1',
          filename: `doc-${uploadIndex}.txt`,
          mime_type: 'text/plain',
          size_bytes: 6,
          sha256: `sha-${uploadIndex}`,
          version: 1,
          created_at: `2026-01-0${uploadIndex}T00:00:01Z`,
          updated_at: `2026-01-0${uploadIndex}T00:00:01Z`,
          deleted_at: null,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => entries }) }),
        update: updateUpload,
        delete: deleteUpload,
      },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
      attachments: {
        put: putAttachment,
        get: async (id: string) => storedAttachments.get(id),
      },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { pullDelta, refreshSnapshot } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.waitFor(() => expect(deleteUpload).toHaveBeenCalledTimes(3));
    stop();

    expect(refreshSnapshot).not.toHaveBeenCalled();
    expect(pullDelta).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.filter(([path]) => path === '/files/upload')).toHaveLength(3);
    expect(putAttachment).toHaveBeenCalledTimes(3);
    expect(putAttachment).toHaveBeenNthCalledWith(1, {
      id: 'att-1',
      userId: 'user-1',
      taskId: 'task-1',
      filename: 'doc-1.txt',
      mimeType: 'text/plain',
      sizeBytes: 6,
      sha256: 'sha-1',
      version: 1,
      createdAt: '2026-01-01T00:00:01Z',
      updatedAt: '2026-01-01T00:00:01Z',
      deletedAt: null,
    });
    expect(deleteUpload.mock.calls.map(([id]) => id)).toEqual(['upload-1', 'upload-2', 'upload-3']);
  });

  it('isolates HTTP 413 to the oversized file, continues uploading queued files, skips failed entries on auto-poll, and retries on demand', async () => {
    vi.useFakeTimers();
    const rows: Array<{
      id: string;
      userId: string;
      taskId: string;
      file: Blob;
      filename: string;
      createdAt: string;
      uploaded?: { id: string; filename: string; mimeType: string; sizeBytes: number; sha256: string };
      error?: string;
    }> = [
      { id: 'upload-big', userId: 'user-1', taskId: 'task-1', file: new Blob(['big']), filename: 'demo.mp4', createdAt: '2026-01-01T00:00:01Z' },
      { id: 'upload-small', userId: 'user-1', taskId: 'task-1', file: new Blob(['pdf']), filename: 'notes.pdf', createdAt: '2026-01-01T00:00:02Z' },
    ];
    const attachments = new Map<string, { id: string }>();
    let allowBigUpload = false;
    const request = vi.fn(async (path: string, options?: { json?: { filename?: string } }) => {
      if (path === '/files/presign') {
        if (options?.json?.filename === 'demo.mp4' && !allowBigUpload) {
          throw new ApiError(413, { detail: 'File exceeds the upload size limit' });
        }
        throw new ApiError(501, { detail: 'Not configured' });
      }
      if (path === '/files/upload') {
        const id = allowBigUpload ? 'att-big' : 'att-small';
        attachments.set(id, { id });
        return {
          id,
          filename: allowBigUpload ? 'demo.mp4' : 'notes.pdf',
          mime_type: allowBigUpload ? 'video/mp4' : 'application/pdf',
          size_bytes: 3,
          sha256: 'abc',
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });
    const reportHttpRestriction = vi.fn();
    const pullDelta = vi.fn(async () => undefined);
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => rows.map((row) => ({ ...row })) }) }),
        update: vi.fn(async (id: string, patch: Record<string, unknown>) => {
          const target = rows.find((row) => row.id === id);
          if (target) Object.assign(target, patch);
          return 1;
        }),
        delete: vi.fn(async (id: string) => {
          const index = rows.findIndex((row) => row.id === id);
          if (index >= 0) rows.splice(index, 1);
        }),
      },
      attachments: { get: async (id: string) => attachments.get(id) },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { reportHttpRestriction, pullDelta } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.advanceTimersByTimeAsync(10);

    // Oversized file gets error, smaller file succeeds and is deleted from queue.
    expect(reportHttpRestriction).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe('upload-big');
    expect(rows[0]?.error).toBe(formatUserError(413, { detail: 'File exceeds the upload size limit' }));
    expect(pullDelta).toHaveBeenCalledTimes(1);

    // Auto-polling skips the failed entry without retrying.
    const callsAfterInitialPass = request.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request.mock.calls.length).toBe(callsAfterInitialPass);

    // Retrying clears the error and immediately uploads without waiting 15s.
    allowBigUpload = true;
    await retryTaskAttachmentUpload(db, 'upload-big');
    await vi.advanceTimersByTimeAsync(10);
    expect(rows).toHaveLength(0);
    expect(pullDelta).toHaveBeenCalledTimes(2);
    stop();
  });

  it('uploads newly added files immediately when triggerTaskAttachmentUploads is called', async () => {
    vi.useFakeTimers();
    const rows: Array<{
      id: string;
      userId: string;
      taskId: string;
      file: Blob;
      filename: string;
      createdAt: string;
    }> = [];
    const attachments = new Map<string, { id: string }>();
    const request = vi.fn(async (path: string) => {
      if (path === '/files/presign') throw new ApiError(501, { detail: 'Not configured' });
      attachments.set('att-new', { id: 'att-new' });
      return { id: 'att-new', filename: 'fresh.pdf', mime_type: 'application/pdf', size_bytes: 5, sha256: 'def' };
    });
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => rows.map((row) => ({ ...row })) }) }),
        update: vi.fn(async () => 1),
        delete: vi.fn(async (id: string) => {
          const index = rows.findIndex((row) => row.id === id);
          if (index >= 0) rows.splice(index, 1);
        }),
      },
      attachments: { get: async (id: string) => attachments.get(id) },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { pullDelta: vi.fn(async () => undefined) } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.advanceTimersByTimeAsync(10);
    expect(request).not.toHaveBeenCalled();

    rows.push({ id: 'upload-new', userId: 'user-1', taskId: 'task-1', file: new Blob(['hello']), filename: 'fresh.pdf', createdAt: '2026-01-01T00:00:03Z' });
    triggerTaskAttachmentUploads();
    await vi.advanceTimersByTimeAsync(10);

    expect(request.mock.calls.map(([path]) => path)).toEqual(['/files/presign', '/files/upload']);
    expect(rows).toHaveLength(0);
    stop();
  });

  it('uploads a 5-file batch and reconciles once via pullDelta without calling refreshSnapshot', async () => {
    const entries = Array.from({ length: 5 }, (_, index) => ({
      id: `upload-${index + 1}`,
      userId: 'user-1',
      taskId: 'task-1',
      file: new Blob([`file-${index + 1}`], { type: 'text/plain' }),
      filename: `file-${index + 1}.txt`,
      createdAt: `2026-01-01T00:00:0${index}Z`,
    }));
    const syncedAttachments = new Map<string, Attachment>();
    const update = vi.fn(async () => 1);
    const remove = vi.fn(async (_id: string) => undefined);
    let uploadIndex = 0;
    const request = vi.fn(async (path: string) => {
      if (path === '/files/presign') throw new ApiError(501, { detail: 'Not configured' });
      uploadIndex += 1;
      return {
        id: `att-${uploadIndex}`,
        filename: `file-${uploadIndex}.txt`,
        mime_type: 'text/plain',
        size_bytes: 6,
        sha256: `sha-${uploadIndex}`,
      };
    });
    const pullDelta = vi.fn(async () => {
      for (let i = 1; i <= 5; i += 1) {
        syncedAttachments.set(`att-${i}`, {
          id: `att-${i}`,
          userId: 'user-1',
          taskId: 'task-1',
          filename: `file-${i}.txt`,
          mimeType: 'text/plain',
          sizeBytes: 6,
          sha256: `sha-${i}`,
          version: 1,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          deletedAt: null,
        });
      }
    });
    const refreshSnapshot = vi.fn(async () => undefined);
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => entries }) }),
        update,
        delete: remove,
      },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
      attachments: { get: async (id: string) => syncedAttachments.get(id) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { pullDelta, refreshSnapshot } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(5));

    expect(pullDelta).toHaveBeenCalledTimes(1);
    expect(refreshSnapshot).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([id]) => id)).toEqual(['upload-1', 'upload-2', 'upload-3', 'upload-4', 'upload-5']);
    stop();
  });

  it('reconciles previously uploaded entries without re-uploading them', async () => {
    const entries = [
      {
        id: 'upload-prev',
        userId: 'user-1',
        taskId: 'task-1',
        file: new Blob(['prev']),
        filename: 'prev.txt',
        createdAt: '2026-01-01T00:00:00Z',
        uploaded: { id: 'att-prev', filename: 'prev.txt', mimeType: 'text/plain', sizeBytes: 4, sha256: 'sha-prev' },
      },
      {
        id: 'upload-new',
        userId: 'user-1',
        taskId: 'task-1',
        file: new Blob(['new']),
        filename: 'new.txt',
        createdAt: '2026-01-01T00:00:01Z',
      },
    ];
    const syncedIds = new Set<string>();
    const update = vi.fn(async () => 1);
    const remove = vi.fn(async (_id: string) => undefined);
    const request = vi.fn(async (path: string) => {
      if (path === '/files/presign') throw new ApiError(501, { detail: 'Not configured' });
      return { id: 'att-new', filename: 'new.txt', mime_type: 'text/plain', size_bytes: 3, sha256: 'sha-new' };
    });
    const pullDelta = vi.fn(async () => {
      syncedIds.add('att-prev');
      syncedIds.add('att-new');
    });
    const refreshSnapshot = vi.fn(async () => undefined);
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => entries }) }),
        update,
        delete: remove,
      },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
      attachments: { get: async (id: string) => (syncedIds.has(id) ? { id } : undefined) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { pullDelta, refreshSnapshot } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(2));

    expect(request.mock.calls.filter(([path]) => path === '/files/upload')).toHaveLength(1);
    expect(pullDelta).toHaveBeenCalledTimes(1);
    expect(refreshSnapshot).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([id]) => id)).toEqual(['upload-prev', 'upload-new']);
    stop();
  });

  it('reconciles files 1 and 2 via one pullDelta when file 3 of 5 fails with HTTP 403', async () => {
    const status = 403;
    vi.useFakeTimers();
    const entries = Array.from({ length: 5 }, (_, index) => ({
      id: `upload-${index + 1}`,
      userId: 'user-1',
      taskId: 'task-1',
      file: new Blob([`file-${index + 1}`]),
      filename: `file-${index + 1}.txt`,
      createdAt: `2026-01-01T00:00:0${index}Z`,
    }));
    const syncedIds = new Set<string>();
    const update = vi.fn(async () => 1);
    const remove = vi.fn(async (_id: string) => undefined);
    let uploadAttempt = 0;
    const request = vi.fn(async (path: string) => {
      if (path === '/files/presign') throw new ApiError(501, { detail: 'Not configured' });
      uploadAttempt += 1;
      if (uploadAttempt === 3) throw new ApiError(status, { detail: 'Rejected on file 3.' });
      return {
        id: `att-${uploadAttempt}`,
        filename: `file-${uploadAttempt}.txt`,
        mime_type: 'text/plain',
        size_bytes: 6,
        sha256: `sha-${uploadAttempt}`,
      };
    });
    const pullDelta = vi.fn(async () => {
      syncedIds.add('att-1');
      syncedIds.add('att-2');
    });
    const refreshSnapshot = vi.fn(async () => undefined);
    const reportHttpRestriction = vi.fn();
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => entries }) }),
        update,
        delete: remove,
      },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
      attachments: { get: async (id: string) => (syncedIds.has(id) ? { id } : undefined) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { pullDelta, refreshSnapshot, reportHttpRestriction } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await flushMicrotasks(20);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(uploadAttempt).toBe(3);
    expect(pullDelta).toHaveBeenCalledTimes(1);
    expect(refreshSnapshot).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([id]) => id)).toEqual(['upload-1', 'upload-2']);
    expect(update).toHaveBeenCalledWith('upload-3', { error: formatUserError(status, { detail: 'Rejected on file 3.' }) });
    expect(reportHttpRestriction).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
    stop();
  });

  it('records attachmentSyncFailed and keeps missing entries queued while deleting confirmed entries', async () => {
    const entries = [
      { id: 'upload-1', userId: 'user-1', taskId: 'task-1', file: new Blob(['a']), filename: 'a.txt', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'upload-2', userId: 'user-1', taskId: 'task-1', file: new Blob(['b']), filename: 'b.txt', createdAt: '2026-01-01T00:00:01Z' },
    ];
    const update = vi.fn(async () => 1);
    const remove = vi.fn(async (_id: string) => undefined);
    let count = 0;
    const request = vi.fn(async (path: string) => {
      if (path === '/files/presign') throw new ApiError(501, { detail: 'Not configured' });
      count += 1;
      return { id: `att-${count}`, filename: `${count}.txt`, mime_type: 'text/plain', size_bytes: 1, sha256: `sha-${count}` };
    });
    const pullDelta = vi.fn(async () => undefined);
    const refreshSnapshot = vi.fn(async () => undefined);
    const db = {
      taskAttachmentUploads: {
        where: () => ({ equals: () => ({ sortBy: async () => entries }) }),
        update,
        delete: remove,
      },
      tasks: { get: async () => ({ id: 'task-1', userId: 'user-1', deletedAt: null, version: 1 }) },
      attachments: { get: async (id: string) => (id === 'att-1' ? { id: 'att-1' } : undefined) },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { pullDelta, refreshSnapshot } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith('upload-2', { error: t('tasks.attachmentSyncFailed') }));

    expect(pullDelta).toHaveBeenCalledTimes(1);
    expect(refreshSnapshot).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([id]) => id)).toEqual(['upload-1']);
    stop();
  });

  it('reconciles a 5-file batch against SyncEngine with 1 sync/pull, 0 snapshots, 0 safety backups, and 0 table wipes', async () => {
    const db = new DailyOSDB(`DailyOSDB-upload-batch-${crypto.randomUUID()}`);
    db.taskAttachmentUploads.hook('reading', (row) => ({
      ...row,
      file: row.file instanceof Blob ? row.file : new Blob([row.filename], { type: 'text/plain' }),
    }));
    const backupSpy = vi.spyOn(safetyBackup, 'createLocalSafetyBackup');
    const tasksBulkDeleteSpy = vi.spyOn(db.tasks, 'bulkDelete');
    const task: Task = {
      id: 'task-1',
      userId: 'user-1',
      version: 1,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      deletedAt: null,
      title: 'Existing task',
      projectId: null,
      content: null,
      priority: 1,
      status: 'todo',
      isAllDay: true,
      startAt: null,
      endAt: null,
      dueAt: null,
      completedAt: null,
      timezone: null,
      rrule: null,
      tagIds: [],
      reminderOffsets: [],
      sortOrder: 0,
    };
    await db.tasks.put(task);
    await db.syncMeta.put({ id: 'sync', lastSeq: 10 });
    await db.taskAttachmentUploads.bulkPut(Array.from({ length: 5 }, (_, index) => ({
      id: `upload-${index + 1}`,
      userId: 'user-1',
      taskId: 'task-1',
      file: new Blob([`payload-${index + 1}`], { type: 'text/plain' }),
      filename: `doc-${index + 1}.txt`,
      createdAt: `2026-01-01T00:00:0${index}Z`,
    })));

    const uploadedPayloads: Array<Record<string, unknown>> = [];
    const urls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/files/presign')) {
        return new Response(JSON.stringify({ detail: 'Not configured' }), { status: 501, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/files/upload')) {
        const index = uploadedPayloads.length + 1;
        const payload = {
          id: `att-${index}`,
          user_id: 'user-1',
          task_id: 'task-1',
          filename: `doc-${index}.txt`,
          mime_type: 'text/plain',
          size_bytes: 9,
          sha256: `sha-${index}`,
          version: 1,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          deleted_at: null,
        };
        uploadedPayloads.push(payload);
        return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/v1/sync/pull?since_seq=10')) {
        return new Response(JSON.stringify({
          last_seq: 15,
          has_more: false,
          changes: uploadedPayloads.map((payload) => ({
            entity_type: 'attachment',
            entity_id: payload.id,
            op: 'upsert',
            payload,
          })),
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const api = new ApiClient({ baseUrl: 'https://dailyos.example', fetch: fetcher });
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-1' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    const sync = new SyncEngine({ db, api, debounceMs: 60_000 });
    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');

    try {
      await vi.waitFor(async () => {
        expect(await db.taskAttachmentUploads.toArray()).toEqual([]);
      });
      expect(await db.attachments.count()).toBe(5);
      expect(await db.tasks.get('task-1')).toMatchObject({ id: 'task-1', title: 'Existing task' });
      expect(urls.filter((url) => url.includes('/api/v1/sync/pull'))).toHaveLength(1);
      expect(urls.filter((url) => url.includes('/api/v1/sync/snapshot'))).toHaveLength(0);
      expect(backupSpy).not.toHaveBeenCalled();
      expect(tasksBulkDeleteSpy).not.toHaveBeenCalled();
    } finally {
      stop();
      sync.stop();
      await db.delete();
    }
  });

  it('falls back to pullSnapshot on HTTP 410 resync_required during pullDelta and still clears the upload queue', async () => {
    const db = new DailyOSDB(`DailyOSDB-upload-410-${crypto.randomUUID()}`);
    db.taskAttachmentUploads.hook('reading', (row) => ({
      ...row,
      file: row.file instanceof Blob ? row.file : new Blob([row.filename], { type: 'text/plain' }),
    }));
    const task: Task = {
      id: 'task-1',
      userId: 'user-1',
      version: 1,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      deletedAt: null,
      title: 'Stale cursor task',
      projectId: null,
      content: null,
      priority: 1,
      status: 'todo',
      isAllDay: true,
      startAt: null,
      endAt: null,
      dueAt: null,
      completedAt: null,
      timezone: null,
      rrule: null,
      tagIds: [],
      reminderOffsets: [],
      sortOrder: 0,
    };
    await db.tasks.put(task);
    await db.syncMeta.put({ id: 'sync', lastSeq: 1 });
    await db.taskAttachmentUploads.put({
      id: 'upload-1',
      userId: 'user-1',
      taskId: 'task-1',
      file: new Blob(['stale'], { type: 'text/plain' }),
      filename: 'stale.txt',
      createdAt: '2026-01-01T00:00:00Z',
    });

    const attachmentRow = {
      id: 'att-410',
      user_id: 'user-1',
      task_id: 'task-1',
      filename: 'stale.txt',
      mime_type: 'text/plain',
      size_bytes: 5,
      sha256: 'sha-410',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      deleted_at: null,
    };
    const urls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/files/presign')) {
        return new Response(JSON.stringify({ detail: 'Not configured' }), { status: 501, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/files/upload')) {
        return new Response(JSON.stringify(attachmentRow), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/v1/sync/pull')) {
        return new Response(JSON.stringify({ detail: { code: 'resync_required' } }), { status: 410, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/sync/snapshot')) {
        return new Response(JSON.stringify({
          last_seq: 50,
          entities: {
            tasks: [{
              id: 'task-1',
              user_id: 'user-1',
              version: 1,
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
              deleted_at: null,
              title: 'Stale cursor task',
              project_id: null,
              content: null,
              priority: 1,
              status: 'todo',
              is_all_day: true,
              start_at: null,
              end_at: null,
              due_at: null,
              completed_at: null,
              timezone: null,
              rrule: null,
              tag_ids: [],
              reminder_offsets: [],
              sort_order: 0,
            }],
            attachments: [attachmentRow],
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const api = new ApiClient({ baseUrl: 'https://dailyos.example', fetch: fetcher });
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-1' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    const sync = new SyncEngine({ db, api, debounceMs: 60_000 });
    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');

    try {
      await vi.waitFor(async () => {
        expect(await db.taskAttachmentUploads.toArray()).toEqual([]);
      });
      expect(await db.attachments.get('att-410')).toMatchObject({ id: 'att-410', filename: 'stale.txt' });
      expect(urls.filter((url) => url.includes('/api/v1/sync/pull'))).toHaveLength(1);
      expect(urls.filter((url) => url.includes('/api/v1/sync/snapshot'))).toHaveLength(1);
    } finally {
      stop();
      sync.stop();
      await db.delete();
    }
  });
});

describe('uploadTaskAttachment', () => {
  const presigned = {
    file_id: 'file-123',
    upload_url: 'https://bucket.r2.cloudflarestorage.com/attachments/file-123',
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain' },
    expires_in: 300,
    upload_token: 'signed-token',
  };

  it('uploads directly via presigned PUT and confirms without sending auth headers to storage', async () => {
    const file = new Blob(['hello world'], { type: 'text/plain' });
    const requestMock = vi.fn(async (path: string) => {
      if (path === '/files/presign') return presigned;
      if (path === '/files/confirm') {
        return {
          id: 'file-123',
          filename: 'notes.txt',
          mime_type: 'text/plain',
          size_bytes: 11,
          sha256: 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9',
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });
    const api = { getWorkspaceKey: () => 'workspace', request: requestMock } as unknown as ApiClient;
    const directFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response());

    const result = await uploadTaskAttachment(api, file, 'notes.txt', 'task-1', directFetch);

    expect(result.id).toBe('file-123');
    expect(requestMock.mock.calls.map(([path]) => path)).toEqual(['/files/presign', '/files/confirm']);
    expect(directFetch).toHaveBeenCalledExactlyOnceWith(presigned.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: file,
      credentials: 'omit',
      redirect: 'error',
    });
  });

  it.each([404, 405, 501])('falls back to multipart /files/upload when /files/presign returns %i', async (status) => {
    const file = new Blob(['fallback'], { type: 'text/plain' });
    const requestMock = vi.fn(async (path: string) => {
      if (path === '/files/presign') {
        throw new ApiError(status, { detail: 'Not configured' });
      }
      if (path === '/files/upload') {
        return {
          id: 'local-1',
          filename: 'fallback.txt',
          mime_type: 'text/plain',
          size_bytes: 8,
          sha256: 'abc',
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });
    const api = { getWorkspaceKey: () => 'workspace', request: requestMock } as unknown as ApiClient;
    const directFetch = vi.fn();

    const result = await uploadTaskAttachment(api, file, 'fallback.txt', 'task-1', directFetch);

    expect(result.id).toBe('local-1');
    expect(directFetch).not.toHaveBeenCalled();
    expect(requestMock).toHaveBeenCalledWith('/files/upload', expect.objectContaining({ method: 'POST' }));
  });

  it.each([
    [404, 'Task not found'],
    [413, 'Upload exceeds the configured per-file size limit'],
  ])('propagates presign rejection %i for %s', async (status, detail) => {
    const file = new Blob(['too big'], { type: 'text/plain' });
    const error = new ApiError(status, { detail });
    const requestMock = vi.fn().mockRejectedValue(error);
    const api = { getWorkspaceKey: () => 'workspace', request: requestMock } as unknown as ApiClient;
    const directFetch = vi.fn();

    await expect(uploadTaskAttachment(api, file, 'big.txt', 'task-1', directFetch)).rejects.toBe(error);
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(directFetch).not.toHaveBeenCalled();
  });

  it('falls back before confirmation when the browser cannot read the PUT response', async () => {
    const file = new Blob(['fallback']);
    const requestMock = vi.fn<typeof ApiClient.prototype.request>()
      .mockResolvedValueOnce(presigned)
      .mockResolvedValueOnce({ id: 'local-1' });
    const api = { getWorkspaceKey: () => 'workspace', request: requestMock } as unknown as Pick<ApiClient, 'getWorkspaceKey' | 'request'>;
    const directFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(uploadTaskAttachment(api, file, 'fallback.txt', 'task-1', directFetch)).resolves.toEqual({ id: 'local-1' });
    expect(requestMock.mock.calls.map(([path]) => path)).toEqual(['/files/presign', '/files/upload']);
    expect((requestMock.mock.calls[1]?.[1]?.body as FormData).get('task_id')).toBe('task-1');
  });

  it.each([403, 404, 501])('surfaces provider HTTP %i without invoking multipart or account restrictions', async (status) => {
    const requestMock = vi.fn<typeof ApiClient.prototype.request>().mockResolvedValueOnce(presigned);
    const api = { getWorkspaceKey: () => 'workspace', request: requestMock } as unknown as Pick<ApiClient, 'getWorkspaceKey' | 'request'>;
    const directFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));

    const error = await uploadTaskAttachment(api, new Blob(), 'notes.txt', 'task-1', directFetch).catch((failure) => failure);

    expect(error).toEqual(new Error(`Object storage upload failed (HTTP ${status})`));
    expect(error).not.toBeInstanceOf(ApiError);
    expect(requestMock.mock.calls.map(([path]) => path)).toEqual(['/files/presign']);
  });

  it.each([404, 405, 501])('propagates confirmation HTTP %i without replaying the upload', async (status) => {
    const error = new ApiError(status, { detail: 'Confirmation failed' });
    const requestMock = vi.fn<typeof ApiClient.prototype.request>()
      .mockResolvedValueOnce(presigned)
      .mockRejectedValueOnce(error);
    const api = { getWorkspaceKey: () => 'workspace', request: requestMock } as unknown as Pick<ApiClient, 'getWorkspaceKey' | 'request'>;
    const directFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response());

    await expect(uploadTaskAttachment(api, new Blob(), 'notes.txt', 'task-1', directFetch)).rejects.toBe(error);
    expect(requestMock.mock.calls.map(([path]) => path)).toEqual(['/files/presign', '/files/confirm']);
  });

  it('does not send a multipart fallback to a different workspace', async () => {
    let workspace = 'original';
    const requestMock = vi.fn<typeof ApiClient.prototype.request>().mockResolvedValueOnce(presigned);
    const api = { getWorkspaceKey: () => workspace, request: requestMock } as unknown as Pick<ApiClient, 'getWorkspaceKey' | 'request'>;
    const directFetch = vi.fn<typeof fetch>().mockImplementation(async () => {
      workspace = 'different';
      throw new TypeError('Failed to fetch');
    });

    await expect(uploadTaskAttachment(api, new Blob(), 'notes.txt', 'task-1', directFetch)).rejects.toMatchObject({ name: 'AbortError' });
    expect(requestMock.mock.calls.map(([path]) => path)).toEqual(['/files/presign']);
  });
});
