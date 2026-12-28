import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../../lib/apiClient';
import { formatUserError } from '../../lib/formatUserError';
import type { DailyOSDB } from '../../storage/db';
import type { SyncEngine } from '../../storage/syncEngine';
import { startTaskAttachmentUploads, uploadTaskAttachment } from './taskFiles';

describe('startTaskAttachmentUploads', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([402, 403, 413, 426])('stops retries after upload HTTP %i and stores a formatted detail', async (status) => {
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
    expect(reportHttpRestriction).toHaveBeenCalledTimes([402, 403, 426].includes(status) ? 1 : 0);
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
    const putAttachment = vi.fn(async () => 'ok');
    const deleteUpload = vi.fn(async (_id: string) => undefined);
    const updateUpload = vi.fn(async () => 1);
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
      attachments: { put: putAttachment },
    } as unknown as DailyOSDB;
    const api = { getAccessToken: () => 'token', getWorkspaceKey: () => 'workspace', request } as unknown as ApiClient;
    const sync = { refreshSnapshot } as unknown as SyncEngine;

    const stop = startTaskAttachmentUploads(db, api, sync, 'user-1');
    await vi.waitFor(() => expect(deleteUpload).toHaveBeenCalledTimes(3));
    stop();

    expect(refreshSnapshot).not.toHaveBeenCalled();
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
