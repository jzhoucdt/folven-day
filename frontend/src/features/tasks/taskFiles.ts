import { t } from '../../i18n';
import { isDemoMode } from '../../demo/demoMode';
import { ApiError, isExplicitRevocation, type ApiClient } from '../../lib/apiClient';
import { formatUserError } from '../../lib/formatUserError';
import type { DailyOSDB, TaskAttachmentUpload } from '../../storage/db';
import type { SyncEngine } from '../../storage/syncEngine';
import type { Attachment } from '../../types/domain';
import { apiClient } from '../../runtime';

export interface UploadResponse {
  id: string;
  user_id?: string;
  task_id?: string | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  version?: number;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

const uploadQueueListeners = new Set<() => void>();

export function notifyTaskAttachmentUploads(): void {
  for (const listener of uploadQueueListeners) listener();
}

function toAttachmentRecord(
  response: UploadResponse,
  fallback: { userId: string; taskId: string; createdAt: string },
): Attachment {
  const now = new Date().toISOString();
  return {
    id: response.id,
    userId: response.user_id ?? fallback.userId,
    taskId: response.task_id !== undefined ? response.task_id : fallback.taskId,
    filename: response.filename,
    mimeType: response.mime_type,
    sizeBytes: response.size_bytes,
    sha256: response.sha256,
    version: typeof response.version === 'number' ? response.version : 1,
    createdAt: response.created_at ?? fallback.createdAt ?? now,
    updatedAt: response.updated_at ?? response.created_at ?? now,
    deletedAt: response.deleted_at ?? null,
  };
}

function toUploadedAttachment(
  uploaded: NonNullable<TaskAttachmentUpload['uploaded']>,
  fallback: { userId: string; taskId: string; createdAt: string },
): Attachment {
  return {
    id: uploaded.id,
    userId: 'userId' in uploaded && typeof uploaded.userId === 'string' ? uploaded.userId : fallback.userId,
    taskId: 'taskId' in uploaded ? uploaded.taskId : fallback.taskId,
    filename: uploaded.filename,
    mimeType: uploaded.mimeType,
    sizeBytes: uploaded.sizeBytes,
    sha256: uploaded.sha256,
    version: 'version' in uploaded && typeof uploaded.version === 'number' ? uploaded.version : 1,
    createdAt: 'createdAt' in uploaded && typeof uploaded.createdAt === 'string' ? uploaded.createdAt : fallback.createdAt,
    updatedAt: 'updatedAt' in uploaded && typeof uploaded.updatedAt === 'string' ? uploaded.updatedAt : fallback.createdAt,
    deletedAt: 'deletedAt' in uploaded ? uploaded.deletedAt : null,
  };
}

interface PresignResponse {
  file_id: string;
  upload_url: string;
  method: string;
  headers: Record<string, string>;
  expires_in: number;
  upload_token: string;
}

export interface AttachmentUploader {
  file: Blob;
  taskId: string;
  filename: string;
  createdAt: string;
  uploaded?: Pick<Attachment, 'id' | 'filename' | 'mimeType' | 'sizeBytes' | 'sha256'>;
  error?: string;
}

async function computeSha256Hex(file: Blob): Promise<string | undefined> {
  if (typeof globalThis.crypto?.subtle?.digest !== 'function' || typeof file.arrayBuffer !== 'function') {
    return undefined;
  }
  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

export async function uploadTaskAttachment(
  api: Pick<ApiClient, 'getWorkspaceKey' | 'request'>,
  file: Blob,
  filename: string,
  taskId?: string,
  directFetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<UploadResponse> {
  const workspace = api.getWorkspaceKey();
  const assertCurrentWorkspace = () => {
    if (workspace !== api.getWorkspaceKey()) throw new DOMException('The active workspace changed', 'AbortError');
  };
  const uploadMultipart = () => {
    assertCurrentWorkspace();
    const body = new FormData();
    body.set('file', file, filename);
    if (taskId) body.set('task_id', taskId);
    return api.request<UploadResponse>('/files/upload', { method: 'POST', body });
  };
  let presigned: PresignResponse;
  try {
    presigned = await api.request<PresignResponse>('/files/presign', {
      method: 'POST',
      json: {
        filename,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: file.size,
        ...(taskId ? { task_id: taskId } : {}),
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError) || ![404, 405, 501].includes(error.status)) throw error;
    if (error.status === 404 && typeof error.body === 'object' && error.body !== null
      && 'detail' in error.body && error.body.detail === 'Task not found') throw error;
    return uploadMultipart();
  }
  assertCurrentWorkspace();
  const sha256Promise = computeSha256Hex(file);
  let putResponse: Response;
  try {
    putResponse = await directFetch(presigned.upload_url, {
      method: presigned.method,
      headers: presigned.headers,
      body: file,
      credentials: 'omit',
      redirect: 'error',
    });
  } catch (error) {
    // Fetch rejects with TypeError when CORS or a network failure prevents reading the PUT response.
    if (!(error instanceof TypeError)) throw error;
    return uploadMultipart();
  }
  if (!putResponse.ok) {
    throw new Error(`Object storage upload failed (HTTP ${putResponse.status})`);
  }
  const sha256 = await sha256Promise;
  assertCurrentWorkspace();
  return api.request<UploadResponse>('/files/confirm', {
    method: 'POST',
    json: {
      upload_token: presigned.upload_token,
      ...(sha256 ? { sha256 } : {}),
    },
  });
}

export function uploadAttachment(file: File, taskId?: string): Promise<{ id: string }> {
  return uploadTaskAttachment(apiClient, file, file.name, taskId);
}

export function startTaskAttachmentUploads(db: DailyOSDB, api: ApiClient, sync: SyncEngine, userId: string): () => void {
  if (typeof api.getAccessToken !== 'function' || !api.getAccessToken()) return () => {};
  const workspace = api.getWorkspaceKey();
  let active = false;
  let stopped = false;
  const pump = async () => {
    if (active || stopped || (!isDemoMode() && !navigator.onLine)) return;
    active = true;
    try {
      const entries = await db.taskAttachmentUploads.where('userId').equals(userId).sortBy('createdAt');
      for (const entry of entries) {
        if (stopped || (!isDemoMode() && !navigator.onLine)) break;
        const task = await db.tasks.get(entry.taskId);
        if (!task || task.userId !== userId || task.deletedAt) {
          await db.taskAttachmentUploads.delete(entry.id);
          continue;
        }
        if (!task.version || stopped || workspace !== api.getWorkspaceKey()) break;
        try {
          let attachment: Attachment;
          if (entry.uploaded) {
            attachment = toUploadedAttachment(entry.uploaded, entry);
          } else {
            const response = await uploadTaskAttachment(api, entry.file, entry.filename, entry.taskId);
            attachment = toAttachmentRecord(response, entry);
            await db.taskAttachmentUploads.update(entry.id, { uploaded: attachment });
          }
          await db.attachments.put(attachment);
          await db.taskAttachmentUploads.delete(entry.id);
        } catch (error) {
          const message = error instanceof ApiError
            ? formatUserError(error.status, error.body)
            : error instanceof Error ? error.message : t('tasks.uploadFailed');
          await db.taskAttachmentUploads.update(entry.id, { error: message });
          if (error instanceof ApiError && [402, 403, 413, 426].includes(error.status)) {
            stopped = true;
            globalThis.removeEventListener('online', retry);
            globalThis.clearInterval(interval);
            if ([402, 403, 426].includes(error.status) && !isExplicitRevocation(error.status, error.body) &&
              typeof sync.reportHttpRestriction === 'function') {
              sync.reportHttpRestriction(error);
            }
          }
          break;
        }
      }
    } catch {
      // A missing account database during sign-out is cleaned up on the next launch.
    } finally {
      active = false;
    }
  };
  const retry = () => { void pump(); };
  uploadQueueListeners.add(retry);
  globalThis.addEventListener('online', retry);
  const interval = globalThis.setInterval(retry, 15_000);
  retry();
  return () => {
    stopped = true;
    uploadQueueListeners.delete(retry);
    globalThis.removeEventListener('online', retry);
    globalThis.clearInterval(interval);
  };
}
