import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../../lib/apiClient';
import { formatUserError } from '../../lib/formatUserError';
import type { DailyOSDB } from '../../storage/db';
import type { SyncEngine } from '../../storage/syncEngine';
import {
  retryTaskAttachmentUpload,
  startTaskAttachmentUploads,
  triggerTaskAttachmentUploads,
  uploadTaskAttachment,
} from './taskFiles';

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
    const refreshSnapshot = vi.fn(async () => undefined);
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
    const sync = { reportHttpRestriction, refreshSnapshot } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.advanceTimersByTimeAsync(10);

    // Oversized file gets error, smaller file succeeds and is deleted from queue.
    expect(reportHttpRestriction).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe('upload-big');
    expect(rows[0]?.error).toBe(formatUserError(413, { detail: 'File exceeds the upload size limit' }));
    expect(refreshSnapshot).toHaveBeenCalledTimes(1);

    // Auto-polling skips the failed entry without retrying.
    const callsAfterInitialPass = request.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request.mock.calls.length).toBe(callsAfterInitialPass);

    // Retrying clears the error and immediately uploads without waiting 15s.
    allowBigUpload = true;
    await retryTaskAttachmentUpload(db, 'upload-big');
    await vi.advanceTimersByTimeAsync(10);
    expect(rows).toHaveLength(0);
    expect(refreshSnapshot).toHaveBeenCalledTimes(2);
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
    const sync = { refreshSnapshot: vi.fn(async () => undefined) } as unknown as SyncEngine;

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
