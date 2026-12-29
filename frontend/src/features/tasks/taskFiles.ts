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

function hasCompleteAttachmentMetadata(response: UploadResponse): boolean {
  return typeof response.user_id === 'string'
    && typeof response.version === 'number'
    && typeof response.created_at === 'string'
    && typeof response.updated_at === 'string';
}

function isCompleteAttachment(uploaded: NonNullable<TaskAttachmentUpload['uploaded']>): uploaded is Attachment {
  return 'userId' in uploaded
    && typeof uploaded.userId === 'string'
    && 'version' in uploaded
    && typeof uploaded.version === 'number'
    && 'createdAt' in uploaded
    && typeof uploaded.createdAt === 'string'
    && 'updatedAt' in uploaded
    && typeof uploaded.updatedAt === 'string';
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
  uploaded?: Attachment | Pick<Attachment, 'id' | 'filename' | 'mimeType' | 'sizeBytes' | 'sha256'>;
  error?: string;
}

const activeUploadIds = new Set<string>();
let activeUploadSnapshot: ReadonlySet<string> = new Set();
const activeUploadListeners = new Set<() => void>();
const uploadTriggers = new Set<() => void>();

function notifyActiveUploads(): void {
  activeUploadSnapshot = new Set(activeUploadIds);
  for (const listener of activeUploadListeners) listener();
}

function setUploadActive(id: string, isActive: boolean): void {
  const changed = isActive ? !activeUploadIds.has(id) : activeUploadIds.has(id);
  if (!changed) return;
  if (isActive) activeUploadIds.add(id);
  else activeUploadIds.delete(id);
  notifyActiveUploads();
}

export function subscribeActiveAttachmentUploads(listener: () => void): () => void {
  activeUploadListeners.add(listener);
  return () => { activeUploadListeners.delete(listener); };
}

export function getActiveAttachmentUploadIds(): ReadonlySet<string> {
  return activeUploadSnapshot;
}

export function triggerTaskAttachmentUploads(): void {
  for (const trigger of uploadTriggers) trigger();
}

export async function retryTaskAttachmentUpload(db: Pick<DailyOSDB, 'taskAttachmentUploads'>, uploadId: string): Promise<void> {
  await db.taskAttachmentUploads.update(uploadId, { error: undefined });
  triggerTaskAttachmentUploads();
}

export async function removeTaskAttachmentUpload(db: Pick<DailyOSDB, 'taskAttachmentUploads'>, uploadId: string): Promise<void> {
  await db.taskAttachmentUploads.delete(uploadId);
}

export function formatAttachmentSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)} KB`;
  const mb = sizeBytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export function attachmentKind(filename: string, mimeType: string): 'image' | 'pdf' | 'doc' {
  const mime = mimeType.toLowerCase();
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'].includes(ext)) return 'image';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  return 'doc';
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
  let pendingTrigger = false;
  let stopped = false;
  let disposed = false;
  const ownedActiveIds = new Set<string>();
  const clearOwnedActive = () => {
    for (const id of ownedActiveIds) setUploadActive(id, false);
    ownedActiveIds.clear();
  };
  const formatErrorMessage = (error: unknown) => (error instanceof ApiError
    ? formatUserError(error.status, error.body)
    : error instanceof Error ? error.message : t('tasks.uploadFailed'));
  const handleRestrictionError = (error: unknown) => {
    if (stopped) return;
    if (error instanceof ApiError && [402, 403, 426].includes(error.status)) {
      stopped = true;
      uploadTriggers.delete(retry);
      globalThis.removeEventListener('online', retry);
      globalThis.clearInterval(interval);
      if ([402, 403, 426].includes(error.status) && !isExplicitRevocation(error.status, error.body) &&
        typeof sync.reportHttpRestriction === 'function') {
        sync.reportHttpRestriction(error);
      }
    }
  };
  const pump = async () => {
    if (stopped || (!isDemoMode() && !navigator.onLine)) return;
    if (active) {
      pendingTrigger = true;
      return;
    }
    active = true;
    pendingTrigger = false;
    try {
      const entries = await db.taskAttachmentUploads.where('userId').equals(userId).sortBy('createdAt');
      const uploadedEntries: Array<{ entryId: string; attachmentId: string }> = [];
      for (const entry of entries) {
        if (stopped || (!isDemoMode() && !navigator.onLine)) break;
        if (entry.error) continue;
        const task = await db.tasks.get(entry.taskId);
        if (!task || task.userId !== userId || task.deletedAt) {
          await db.taskAttachmentUploads.delete(entry.id);
          continue;
        }
        if (workspace !== api.getWorkspaceKey()) break;
        if (!task.version) continue;
        ownedActiveIds.add(entry.id);
        setUploadActive(entry.id, true);
        try {
          let uploaded = entry.uploaded;
          if (!uploaded) {
            const response = await uploadTaskAttachment(api, entry.file, entry.filename, entry.taskId);
            if (hasCompleteAttachmentMetadata(response)) {
              const attachment = toAttachmentRecord(response, entry);
              uploaded = attachment;
              if (typeof db.attachments?.put === 'function') {
                await db.attachments.put(attachment);
              }
            } else {
              uploaded = {
                id: response.id, filename: response.filename, mimeType: response.mime_type,
                sizeBytes: response.size_bytes, sha256: response.sha256,
              };
            }
            await db.taskAttachmentUploads.update(entry.id, { uploaded });
          } else if (isCompleteAttachment(uploaded) && typeof db.attachments?.put === 'function') {
            await db.attachments.put(uploaded);
          }
          uploadedEntries.push({ entryId: entry.id, attachmentId: uploaded.id });
        } catch (error) {
          await db.taskAttachmentUploads.update(entry.id, { error: formatErrorMessage(error) });
          handleRestrictionError(error);
          if (!(error instanceof ApiError && error.status === 413)) break;
        } finally {
          ownedActiveIds.delete(entry.id);
          setUploadActive(entry.id, false);
        }
      }
      if (uploadedEntries.length > 0 && !disposed && workspace === api.getWorkspaceKey() && (isDemoMode() || navigator.onLine)) {
        try {
          await sync.pullDelta();
          if (workspace !== api.getWorkspaceKey()) return;
          for (const { entryId, attachmentId } of uploadedEntries) {
            const existing = await db.attachments.get(attachmentId);
            if (existing) {
              await db.taskAttachmentUploads.delete(entryId);
            } else {
              await db.taskAttachmentUploads.update(entryId, { error: t('tasks.attachmentSyncFailed') });
            }
          }
        } catch (error) {
          const message = formatErrorMessage(error);
          for (const { entryId } of uploadedEntries) {
            await db.taskAttachmentUploads.update(entryId, { error: message });
          }
          handleRestrictionError(error);
        }
      }
    } catch {
      // A missing account database during sign-out is cleaned up on the next launch.
    } finally {
      active = false;
      if (pendingTrigger && !stopped) {
        pendingTrigger = false;
        void pump();
      }
    }
  };
  const retry = () => { void pump(); };
  uploadTriggers.add(retry);
  globalThis.addEventListener('online', retry);
  const interval = globalThis.setInterval(retry, 15_000);
  retry();
  return () => {
    disposed = true;
    stopped = true;
    pendingTrigger = false;
    uploadTriggers.delete(retry);
    globalThis.removeEventListener('online', retry);
    globalThis.clearInterval(interval);
    clearOwnedActive();
  };
}
