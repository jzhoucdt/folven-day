import { isCaptivePortalResponse } from '@folven/auth';
import { t } from '../i18n';

export type NetworkErrorKind = 'captive_portal' | 'server_unavailable' | 'malformed_response' | 'offline' | 'timeout' | 'aborted';

export class NetworkGuardError extends Error {
  readonly kind: NetworkErrorKind;
  readonly status?: number;
  readonly cause?: unknown;
  readonly retryable: boolean;

  constructor(kind: NetworkErrorKind, options: { status?: number; cause?: unknown } = {}) {
    super(`Network request failed: ${kind}`);
    this.name = 'NetworkGuardError';
    this.kind = kind;
    this.status = options.status;
    this.cause = options.cause;
    this.retryable = kind !== 'aborted';
  }
}

const htmlMarker = /<!doctype\s+html|<\s*(?:html|head|body|title|script|meta|form)(?:\s|>|\/)/i;

export function looksLikeHtmlResponse(body: string): boolean {
  return htmlMarker.test(body);
}

export function isHtmlContentType(contentType: string | null): boolean {
  const normalized = contentType?.toLowerCase() ?? '';
  return normalized.includes('text/html') || normalized.includes('application/xhtml+xml');
}

export function detectCaptivePortal(response: Response, requestedUrl: string | URL, allowedOrigin?: string): boolean {
  if (response.status < 200 || response.status >= 400 || response.status === 204) return false;
  const contentType = response.headers.get('content-type');
  // The shared helper also interprets opaque redirects and 3xx Location headers.
  const hasHtml = response.status < 300 && response.type !== 'opaqueredirect'
    ? isCaptivePortalResponse(response)
    : isHtmlContentType(contentType);
  if (hasHtml) return true;
  const requestedOrigin = new URL(requestedUrl).origin;
  let responseOrigin = requestedOrigin;
  try { if (response.url) responseOrigin = new URL(response.url).origin; } catch { return false; }
  const unexpectedRedirect = response.redirected && responseOrigin !== requestedOrigin && responseOrigin !== allowedOrigin;
  return unexpectedRedirect && !/(?:application\/json|\+json)/i.test(contentType ?? '');
}

function plainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function malformed(): never { throw new NetworkGuardError('malformed_response'); }

export function validateAuthConfigResponse(data: unknown): Record<string, unknown> {
  if (!plainObject(data)) malformed();
  const result = { ...data };
  for (const key of ['auth_mode', 'signup_mode', 'provider', 'site_key', 'canonical_origin', 'terms_version', 'privacy_version', 'version', 'server_version', 'api_version']) {
    if (key in result && typeof result[key] !== 'string') delete result[key];
  }
  for (const key of ['allow_signup', 'needs_setup', 'folvenId', 'enabled', 'local_login_enabled']) {
    if (key in result && typeof result[key] !== 'boolean') delete result[key];
  }
  if ('announcements' in result && !Array.isArray(result.announcements)) delete result.announcements;
  if ('aliyunCaptcha' in result && !plainObject(result.aliyunCaptcha)) delete result.aliyunCaptcha;
  if ('oidc' in result && !plainObject(result.oidc)) delete result.oidc;
  return result;
}

export function validateHealthResponse(data: unknown): Record<string, unknown> {
  if (!plainObject(data)) malformed();
  const result = { ...data };
  for (const key of ['version', 'status', 'canonical_origin', 'server_version', 'api_version']) {
    if (key in result && typeof result[key] !== 'string') delete result[key];
  }
  return result;
}

function validSequence(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function validateSyncPullResponse(data: unknown): Record<string, unknown> {
  if (!plainObject(data) || !Array.isArray(data.changes)) malformed();
  const result = { ...data };
  const changes = data.changes;
  for (const change of changes) {
    if (!plainObject(change)) malformed();
    const entityType = change.entityType ?? change.entity_type;
    const entityId = change.entityId ?? change.entity_id;
    if (typeof entityType !== 'string' || typeof entityId !== 'string' ||
        (change.op !== 'upsert' && change.op !== 'delete')) malformed();
    if (change.op === 'upsert' && !plainObject(change.payload)) malformed();
    if (change.op === 'delete' && (!validSequence(change.version) || typeof (change.deletedAt ?? change.deleted_at) !== 'string')) malformed();
  }
  const seq = result.lastSeq ?? result.last_seq ?? result.latest_seq;
  if (seq !== undefined && !validSequence(seq)) malformed();
  const more = result.hasMore ?? result.has_more;
  if (more !== undefined && typeof more !== 'boolean') malformed();
  if (result.lastSeq === undefined && seq !== undefined) result.lastSeq = seq;
  if (result.hasMore === undefined && result.has_more !== undefined) result.hasMore = result.has_more;
  return result;
}

export function validateSyncPushResponse(data: unknown): Record<string, unknown> {
  if (!plainObject(data) || !Array.isArray(data.results)) malformed();
  const result = { ...data };
  const results = data.results;
  for (const item of results) {
    if (!plainObject(item) || typeof (item.clientMutationId ?? item.client_mutation_id) !== 'string' ||
        !['applied', 'duplicate', 'conflict', 'rejected', 'retry', 'invalid_entity', 'invalid_op', 'not_found', 'mutation_id_conflict', 'invalid_payload'].includes(String(item.status))) malformed();
  }
  const seq = result.lastSeq ?? result.last_seq;
  if (seq !== undefined && !validSequence(seq)) malformed();
  if (result.lastSeq === undefined && result.last_seq !== undefined) result.lastSeq = result.last_seq;
  return result;
}

export function classifyNetworkError(error: unknown): NetworkErrorKind | null {
  // Day distinguishes cancellation from timeout and preserves structured API errors.
  if (error instanceof NetworkGuardError) return error.kind;
  if (error instanceof SyntaxError) return 'malformed_response';
  if (error === null || typeof error !== 'object') return null;
  const name = 'name' in error && typeof error.name === 'string' ? error.name : '';
  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
  if (name === 'SyntaxError') return 'malformed_response';
  if (name === 'AbortError') return 'aborted';
  if (name === 'TimeoutError') return 'timeout';
  if ('status' in error && typeof error.status === 'number') {
    const body = 'body' in error ? error.body : undefined;
    const isHtml = typeof body === 'string' && looksLikeHtmlResponse(body);
    if (error.status >= 200 && error.status < 400 && isHtml) return 'captive_portal';
    if (error.status >= 500 && isHtml) return 'server_unavailable';
    if ([502, 503, 504].includes(error.status) && (body === undefined || body === null || typeof body === 'string')) {
      return 'server_unavailable';
    }
  }
  if (/failed to fetch|networkerror|load failed|fetch failed|connection lost|network request failed|offline/i.test(message)) return 'offline';
  return null;
}

export function formatNetworkError(error: unknown): string | null {
  const kind = classifyNetworkError(error);
  if (!kind) return null;
  return t(`error.network.${kind}` as Parameters<typeof t>[0]);
}
