import { ApiError } from './apiClient';
import { validateExternalActionUrl } from './safeExternalActionUrl';

export interface CloudSyncRestriction {
  source: 'http' | 'ws';
  status: number;
  code?: string;
  detail?: string;
  actionUrl?: string;
  actionLabel?: string;
  occurredAt: string;
}

const htmlLooking = /^\s*</;

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text && !htmlLooking.test(text) ? text : undefined;
}

function parseRaw(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const text = raw.trim();
  if (!text || htmlLooking.test(text)) return undefined;
  if (text.startsWith('{') || text.startsWith('[')) {
    try { return JSON.parse(text); } catch { return text; }
  }
  return text;
}

export function parseServerActionPayload(raw: unknown, syncServerBaseUrl?: string | null): {
  code?: string;
  detail?: string;
  actionUrl?: string;
  actionLabel?: string;
} {
  const parsed = parseRaw(raw);
  const outer = recordOf(parsed);
  const nested = recordOf(outer?.detail);
  const source = nested ?? outer;
  if (!source) return { detail: cleanText(parsed) };

  const codeValue = source.code ?? source.error_code ?? outer?.code ?? outer?.error_code;
  const code = cleanText(codeValue);
  const detail = cleanText(source.detail) ?? cleanText(source.message) ??
    (typeof outer?.detail === 'string' ? cleanText(outer.detail) : undefined) ?? cleanText(outer?.message);
  const rawActionUrl = source.action_url ?? source.actionUrl ?? outer?.action_url ?? outer?.actionUrl;
  const validatedActionUrl = validateExternalActionUrl(rawActionUrl, syncServerBaseUrl) ?? undefined;
  const actionLabel = cleanText(source.action_label ?? source.actionLabel ?? outer?.action_label ?? outer?.actionLabel);
  return { code, detail, actionUrl: validatedActionUrl, actionLabel };
}

export function isCloudRestrictionHttpStatus(status: number): boolean {
  return [402, 403, 426].includes(status);
}

export function createHttpSyncRestriction(error: ApiError, syncServerBaseUrl?: string | null): CloudSyncRestriction {
  return {
    source: 'http',
    status: error.status,
    ...parseServerActionPayload(error.body, syncServerBaseUrl),
    occurredAt: new Date().toISOString(),
  };
}

export function createWsSyncRestriction(code: number, reason: string, syncServerBaseUrl?: string | null): CloudSyncRestriction {
  return {
    source: 'ws',
    status: code,
    ...parseServerActionPayload(reason, syncServerBaseUrl),
    occurredAt: new Date().toISOString(),
  };
}
