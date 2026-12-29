import { exportFileOnAndroid, isAndroidCapacitor } from '../native/androidBridge';

export const BLOB_REVOKE_DELAY_MS = 60_000;
const DEFAULT_FILENAME = 'download';
const DEFAULT_MIME_TYPE = 'application/octet-stream';
const MAX_FILENAME_LENGTH = 200;
const RESERVED_FILENAME_CHARS = new Set(['/', '\\', ':', '*', '?', '"', '<', '>', '|']);

export interface DownloadBlobResult {
  method: 'android' | 'share' | 'anchor';
  cancelled: boolean;
}

export function sanitizeFilename(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed) return DEFAULT_FILENAME;

  let cleaned = '';
  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index] ?? '';
    const code = trimmed.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) continue;
    cleaned += RESERVED_FILENAME_CHARS.has(ch) ? '_' : ch;
  }

  cleaned = cleaned
    .replace(/\.{2,}/g, '.')
    .replace(/_{2,}/g, '_')
    .replace(/^[._\s]+/, '')
    .replace(/[.\s]+$/, '');

  if (!cleaned) return DEFAULT_FILENAME;
  if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned;

  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0 && lastDot < cleaned.length - 1) {
    const extension = cleaned.slice(lastDot);
    if (extension.length <= 20) {
      const stem = cleaned.slice(0, MAX_FILENAME_LENGTH - extension.length).replace(/[.\s]+$/, '');
      if (stem) return `${stem}${extension}`;
    }
  }

  const truncated = cleaned.slice(0, MAX_FILENAME_LENGTH).replace(/[.\s]+$/, '');
  return truncated || DEFAULT_FILENAME;
}

function normalizeMimeType(mimeType: string | undefined, blobType: string): string {
  const raw = mimeType?.trim() || blobType.trim() || DEFAULT_MIME_TYPE;
  return raw;
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const slice = bytes.subarray(offset, offset + chunkSize);
      chunks.push(String.fromCharCode(...slice));
    }
    return btoa(chunks.join(''));
  }

  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file data'));
    reader.readAsDataURL(blob);
  });
}

function isMobileWeb(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (typeof uaData?.mobile === 'boolean') return uaData.mobile;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent ?? '');
}

function isAbortError(error: unknown): boolean {
  return (error instanceof Error || (typeof error === 'object' && error !== null && 'name' in error)) &&
    (error as { name?: unknown }).name === 'AbortError';
}

function isShareFallbackError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'NotAllowedError' || name === 'TypeError';
}

function downloadViaAnchor(blob: Blob, filename: string): DownloadBlobResult {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } catch (error) {
    link.remove();
    URL.revokeObjectURL(url);
    throw error;
  }
  window.setTimeout(() => {
    link.remove();
  }, 0);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, BLOB_REVOKE_DELAY_MS);
  return { method: 'anchor', cancelled: false };
}

export async function downloadBlob(blob: Blob, filename: string, mimeType?: string): Promise<DownloadBlobResult> {
  const safeFilename = sanitizeFilename(filename);
  const resolvedMimeType = normalizeMimeType(mimeType, blob.type);

  if (isAndroidCapacitor()) {
    const base64Data = await blobToBase64(blob);
    const result = await exportFileOnAndroid({
      filename: safeFilename,
      mimeType: resolvedMimeType,
      base64Data,
    });
    if (result) {
      return { method: 'android', cancelled: Boolean(result.cancelled) };
    }
  }

  if (
    isMobileWeb() &&
    typeof File !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function'
  ) {
    const file = new File([blob], safeFilename, { type: resolvedMimeType });
    const shareData: ShareData = { files: [file], title: safeFilename };
    let canShare = false;
    try {
      canShare = navigator.canShare(shareData);
    } catch {
      canShare = false;
    }
    if (canShare) {
      try {
        await navigator.share(shareData);
        return { method: 'share', cancelled: false };
      } catch (error) {
        if (isAbortError(error)) {
          return { method: 'share', cancelled: true };
        }
        if (!isShareFallbackError(error)) {
          throw error;
        }
      }
    }
  }

  return downloadViaAnchor(blob, safeFilename);
}
