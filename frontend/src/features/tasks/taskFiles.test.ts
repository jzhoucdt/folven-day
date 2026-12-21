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
    const request = vi.fn(async () => { throw new ApiError(status, { detail: 'Server upload detail.' }); });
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

    expect(request).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('upload-1', { error: formatUserError(status, { detail: 'Server upload detail.' }) });
    expect(reportHttpRestriction).toHaveBeenCalledTimes([402, 403, 426].includes(status) ? 1 : 0);
    stop();
  });
});

describe('uploadTaskAttachment', () => {
  it('uploads directly via presigned PUT and confirms without sending auth headers to storage', async () => {
    const file = new Blob(['hello world'], { type: 'text/plain' });
    const apiRequests: Array<{ path: string; options: unknown }> = [];
    const requestMock = vi.fn(async (path: string, options?: unknown) => {
      apiRequests.push({ path, options });
      if (path === '/files/presign') {
        return {
          file_id: 'file-123',
          upload_url: 'https://bucket.r2.cloudflarestorage.com/attachments/file-123',
          method: 'PUT',
          headers: { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' },
          expires_in: 300,
          upload_token: 'signed-token',
        };
      }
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
    const api = { request: requestMock } as unknown as Pick<ApiClient, 'request'>;
    const directFetch = vi.fn(async () => new Response(null, { status: 200 }));

    const result = await uploadTaskAttachment(api, file, 'notes.txt', 'task-1', directFetch);

    expect(result.id).toBe('file-123');
    expect(apiRequests.map((entry) => entry.path)).toEqual(['/files/presign', '/files/confirm']);
    expect(directFetch).toHaveBeenCalledTimes(1);
    const [putUrl, putInit] = directFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(putUrl).toBe('https://bucket.r2.cloudflarestorage.com/attachments/file-123');
    expect(putInit.method).toBe('PUT');
    expect(putInit.headers).toEqual({ 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
    expect((putInit.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it.each([501, 404])('falls back to multipart /files/upload when /files/presign returns %i', async (status) => {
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
    const api = { request: requestMock } as unknown as Pick<ApiClient, 'request'>;
    const directFetch = vi.fn();

    const result = await uploadTaskAttachment(api, file, 'fallback.txt', 'task-1', directFetch);

    expect(result.id).toBe('local-1');
    expect(directFetch).not.toHaveBeenCalled();
    expect(requestMock).toHaveBeenCalledWith('/files/upload', expect.objectContaining({ method: 'POST' }));
  });

  it('rethrows validation and quota errors without falling back to /files/upload', async () => {
    const file = new Blob(['too big'], { type: 'text/plain' });
    const requestMock = vi.fn(async () => {
      throw new ApiError(413, { detail: 'Upload exceeds the configured per-file size limit' });
    });
    const api = { request: requestMock } as unknown as Pick<ApiClient, 'request'>;
    const directFetch = vi.fn();

    await expect(uploadTaskAttachment(api, file, 'big.txt', 'task-1', directFetch)).rejects.toThrow('HTTP 413');
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(directFetch).not.toHaveBeenCalled();
  });
});
