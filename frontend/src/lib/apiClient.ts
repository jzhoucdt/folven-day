import { t } from '../i18n';
import { getNativeSession, isAndroidCapacitor } from '../native/androidBridge';
import { isTauri } from '../native/tauriBridge';
import { abortable, withRequestTimeout } from './requestTimeout';
import { detectCaptivePortal, looksLikeHtmlResponse, NetworkGuardError, validateAuthConfigResponse, validateHealthResponse, validateSyncPullResponse, validateSyncPushResponse } from './networkGuard';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  userId?: string;
}

export interface ApiClientOptions {
  baseUrl?: string;
  restoreServerConfiguration?: boolean;
  fetch?: typeof globalThis.fetch;
  tokens?: AuthTokens;
  persistSession?: boolean;
  localFirst?: boolean;
}

export interface ApiRequestOptions extends Omit<RequestInit, "body"> {
  body?: Exclude<BodyInit, ReadableStream> | null;
  json?: unknown;
  auth?: boolean;
  allowLocal?: boolean;
}

export type SyncMode = 'local' | 'cloud' | 'self-hosted';

interface Session {
  tokens: AuthTokens;
  refresh?: Promise<void>;
}

const serverKey = 'dailyos-api-server';
const sessionKey = 'dailyos-api-session';
const defaultOfficialCloudUrl = 'https://daily.jzhou.zj.cn';
const legacyOfficialCloudUrl = 'https://day.folven.cn';
const cloudCanonicalOriginKey = 'dailyos-cloud-canonical-origin';

export function validateCanonicalCloudOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value || /[\s\x00-\x1f\x7f\\]/.test(value)) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash ||
        url.pathname !== '/' ||
        !(host === 'folven.cn' || host.endsWith('.folven.cn') || host.endsWith('.jzhou.zj.cn'))) return null;
    return url.origin;
  } catch { return null; }
}

function readLocal(key: string): string | null {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch { /* The current session still works without browser storage. */ }
}

function tokenClaims(token?: string): { sub?: string; sid?: string } {
  try {
    const segment = token?.split('.')[1];
    const claims: unknown = segment && JSON.parse(atob(segment.replace(/-/g, '+').replace(/_/g, '/')));
    return claims && typeof claims === 'object' ? claims : {};
  } catch { return {}; }
}

function isLanHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname.endsWith('.local')) return true;
  const octets = hostname.split('.');
  if (octets.length !== 4 || !octets.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return false;
  const [first, second] = octets.map(Number);
  if (first === undefined || second === undefined) return false;
  return first === 127 || first === 10 || (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31);
}

function parseBareServer(input: string): URL {
  const url = new URL(`https://${input}`);
  return isLanHost(url.hostname) ? new URL(`http://${input}`) : url;
}

function normalizeServer(value: string): string {
  const input = value.trim();
  if (!input) return '';
  const url = /^https?:\/\//i.test(input) ? new URL(input) : parseBareServer(input);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError(t('error.serverAddress'));
  }
  return url.href.replace(/\/+$/, '');
}

function readStoredServer(): string {
  return normalizeServer(readLocal(serverKey) ?? '');
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
    public readonly retryAfterMs?: number,
  ) {
    super(`API request failed with HTTP ${status}`);
    this.name = "ApiError";
  }
}

async function readBody(response: Response, requestedUrl?: URL, allowedOrigin?: string): Promise<unknown> {
  if (response.status === 204) return undefined;
  const body = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  const isJsonType = contentType.toLowerCase().includes("json");

  if ([502, 503, 504].includes(response.status)) {
    if (!body || !isJsonType || looksLikeHtmlResponse(body)) {
      throw new NetworkGuardError('server_unavailable', { status: response.status });
    }
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Gateway returned broken JSON on 502/503/504 — treat as server_unavailable.
    }
    throw new NetworkGuardError('server_unavailable', { status: response.status });
  }

  if (requestedUrl && detectCaptivePortal(response, requestedUrl, allowedOrigin)) {
    throw new NetworkGuardError('captive_portal', { status: response.status });
  }
  if (!body) return undefined;
  if (response.ok && looksLikeHtmlResponse(body)) throw new NetworkGuardError('captive_portal', { status: response.status });

  if (!isJsonType && !/^[\s]*[\[{]/.test(body)) return body;

  try {
    return JSON.parse(body);
  } catch (error) {
    if (response.ok) throw new NetworkGuardError('malformed_response', { status: response.status, cause: error });
    return body;
  }
}

function parseTokens(value: unknown): AuthTokens {
  if (typeof value === "object" && value !== null) {
    const body = value as Record<string, unknown>;
    const accessToken = body.access_token ?? body.accessToken;
    const refreshToken = body.refresh_token ?? body.refreshToken;
    if (typeof accessToken === "string" && accessToken && typeof refreshToken === "string" && refreshToken) {
      return { accessToken, refreshToken };
    }
  }

  throw new TypeError("Refresh response must include both rotated session tokens");
}

export class ApiClient {
  private readonly defaultBaseUrl: string;
  private readonly persistSession: boolean;
  private readonly localFirst: boolean;
  private configuredBaseUrl = '';
  private readonly fetcher: typeof globalThis.fetch;
  private session: Session | null = null;
  private readonly sessionListeners = new Set<(authenticated: boolean) => void>();
  private readonly revocationListeners = new Set<(reason: string) => void>();
  private canonicalCloudOrigin = '';
  private readonly baseUrlListeners = new Set<(baseUrl: string) => void>();

  constructor(options: ApiClientOptions = {}) {
    this.defaultBaseUrl = (options.baseUrl ?? import.meta.env?.VITE_OFFICIAL_API_BASE ?? import.meta.env?.VITE_API_BASE_URL ??
      '').trim();
    this.persistSession = options.persistSession === true;
    this.localFirst = options.localFirst === true;
    this.fetcher = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    if (this.persistSession) {
      if (options.restoreServerConfiguration !== false) {
        try { this.configuredBaseUrl = readStoredServer(); } catch { /* Use the default server. */ }
        this.canonicalCloudOrigin = validateCanonicalCloudOrigin(readLocal(cloudCanonicalOriginKey)) ?? '';
      }
      const tokens = this.readSession();
      this.session = tokens ? { tokens } : null;
      globalThis.addEventListener?.('storage', this.handleStoredSession);
    }
    if (options.tokens) this.setTokens(options.tokens);
  }

  setTokens(tokens: AuthTokens | null): void {
    this.session = tokens && { tokens: { ...tokens } };
    this.saveSession();
    this.emitSession();
  }

  private emitSession(): void {
    for (const listener of this.sessionListeners) listener(this.session !== null);
  }

  isNative(): boolean {
    return isAndroidCapacitor() || isTauri();
  }

  getConfiguredBaseUrl(): string {
    return this.configuredBaseUrl || this.canonicalCloudOrigin || this.defaultBaseUrl;
  }

  getOfficialBaseUrl(): string { return this.canonicalCloudOrigin || this.defaultBaseUrl; }

  private isManagedCloudTarget(): boolean {
    return !this.configuredBaseUrl || this.configuredBaseUrl === defaultOfficialCloudUrl || this.configuredBaseUrl === legacyOfficialCloudUrl ||
      (Boolean(this.defaultBaseUrl) && this.configuredBaseUrl === this.defaultBaseUrl.replace(/\/+$/, '')) ||
      (Boolean(this.canonicalCloudOrigin) && this.configuredBaseUrl === this.canonicalCloudOrigin);
  }

  getSyncMode(): SyncMode {
    return !this.getAccessToken() ? 'local' : this.isManagedCloudTarget() ? 'cloud' : 'self-hosted';
  }

  setBaseUrl(value: string): void {
    const next = normalizeServer(value);
    if (next === this.configuredBaseUrl) return;
    const previous = this.getConfiguredBaseUrl();
    this.configuredBaseUrl = next;
    if (this.persistSession) writeLocal(serverKey, next || null);
    if (this.session && previous !== this.getConfiguredBaseUrl()) this.setTokens(null);
  }

  getWorkspaceKey(): string {
    const userId = this.getUserId();
    if (!userId) return '';
    const origin = this.isManagedCloudTarget()
      ? new URL(
        // Preserve the local workspace namespace when the built-in cloud endpoint changes.
        this.defaultBaseUrl === defaultOfficialCloudUrl ? legacyOfficialCloudUrl : this.defaultBaseUrl || '/',
        globalThis.location?.origin || 'http://localhost',
      ).origin
      : this.resolveUrl('').origin;
    return JSON.stringify([origin, userId]);
  }

  subscribeBaseUrl(listener: (baseUrl: string) => void): () => void {
    this.baseUrlListeners.add(listener);
    return () => { this.baseUrlListeners.delete(listener); };
  }

  applyCanonicalOrigin(candidate: unknown): boolean {
    if (!this.isManagedCloudTarget()) return false;
    const nextOrigin = validateCanonicalCloudOrigin(candidate);
    if (!nextOrigin) return false;
    const currentEffective = this.getConfiguredBaseUrl().replace(/\/+$/, '');
    if (nextOrigin === currentEffective && this.canonicalCloudOrigin === nextOrigin) return false;
    this.canonicalCloudOrigin = nextOrigin;
    if (this.configuredBaseUrl) {
      this.configuredBaseUrl = '';
      if (this.persistSession) writeLocal(serverKey, null);
    }
    if (this.persistSession) writeLocal(cloudCanonicalOriginKey, nextOrigin);
    this.saveSession();
    for (const listener of this.baseUrlListeners) listener(nextOrigin);
    return true;
  }

  getUserId(): string | undefined {
    const tokens = this.session?.tokens;
    const userId = tokens?.userId || tokenClaims(tokens?.accessToken).sub;
    return typeof userId === 'string' && userId ? userId : undefined;
  }

  getSessionId(): string | undefined {
    const sessionId = tokenClaims(this.getAccessToken()).sid;
    return typeof sessionId === 'string' ? sessionId : undefined;
  }

  async revokeSession(id = this.getSessionId()): Promise<void> {
    const session = this.session;
    const current = id === this.getSessionId();
    if (id) {
      try {
        await this.request(`/api/v1/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch (error) {
        if (!current || !(error instanceof ApiError) || ![401, 404].includes(error.status)) throw error;
      }
    }
    if (current && this.session === session) this.setTokens(null);
  }

  revokeOtherSessions(): Promise<{ revoked_count: number }> {
    return this.request('/api/v1/auth/sessions/revoke-others', { method: 'POST' });
  }

  subscribeSession(listener: (authenticated: boolean) => void): () => void {
    this.sessionListeners.add(listener);
    listener(this.session !== null);
    return () => { this.sessionListeners.delete(listener); };
  }

  subscribeRevocation(listener: (reason: string) => void): () => void {
    this.revocationListeners.add(listener);
    return () => { this.revocationListeners.delete(listener); };
  }

  revokeLocally(reason: string): void {
    if (!this.session) return;
    this.setTokens(null);
    for (const listener of this.revocationListeners) listener(reason);
  }

  getAccessToken(): string | undefined {
    return this.session?.tokens.accessToken;
  }

  getRefreshToken(): string | undefined {
    return this.session?.tokens.refreshToken;
  }

  resolveUrl(path: string): URL {
    const origin = globalThis.location?.origin;
    const base = new URL(this.getConfiguredBaseUrl() || "/", origin);
    base.pathname = `${base.pathname.replace(/\/+$/, "")}/`;
    base.search = "";
    base.hash = "";

    const url = new URL(path.replace(/^\/+/, ""), base);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== base.origin) {
      throw new TypeError("API requests must use the configured HTTP(S) origin");
    }
    return url;
  }

  request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    return this.send(path, options, (response, url) => this.decodeJsonResponse<T>(response, url));
  }

  private async decodeJsonResponse<T>(response: Response, url: URL): Promise<T> {
    const result = await readBody(response, url, this.allowedRedirectOrigin(response));
    const path = url.pathname.replace(/\/+$/, '');
    if (path === '/api/v1/auth/config') return validateAuthConfigResponse(result) as T;
    if (path === '/api/v1/health' || path === '/api/v1/healthz') return validateHealthResponse(result) as T;
    if (path === '/api/v1/sync/pull') return validateSyncPullResponse(result) as T;
    if (path === '/api/v1/sync/push') return validateSyncPushResponse(result) as T;
    return result as T;
  }

  private allowedRedirectOrigin(response: Response): string | undefined {
    if (this.canonicalCloudOrigin) return this.canonicalCloudOrigin;
    if (!this.isManagedCloudTarget() || !response.url) return undefined;
    try { return validateCanonicalCloudOrigin(new URL(response.url).origin) ?? undefined; } catch { return undefined; }
  }

  requestBlob(path: string, options: ApiRequestOptions = {}): Promise<Blob> {
    return this.send(path, options, (response) => response.blob());
  }

  private async send<T>(path: string, options: ApiRequestOptions, decode: (response: Response, url: URL) => Promise<T>): Promise<T> {
    const { auth = true, allowLocal = false, json, signal: callerSignal, ...init } = options;
    const method = (init.method || 'GET').toUpperCase();
    const publicAuthDiscovery = /^\/?api\/v1\/auth\//.test(path) ||
      (/^\/?api\/id\/config$/.test(path) && method === 'GET') ||
      (/^\/?api\/id\/(?:invites\/validate|sms\/send-code|register|login)$/.test(path) && method === 'POST');
    if (this.localFirst && this.getSyncMode() === 'local' && !(allowLocal && !auth && publicAuthDiscovery)) {
      throw new DOMException('Network requests are disabled in the local workspace', 'InvalidStateError');
    }
    const url = this.resolveUrl(path);
    const headers = new Headers(init.headers);
    if (json !== undefined) {
      if (init.body != null) throw new TypeError("API request accepts either body or json");
      init.body = JSON.stringify(json);
      if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    }

    const session = auth ? this.session : null;
    const sentTokens = session?.tokens;
    if (sentTokens) headers.set("Authorization", `Bearer ${sentTokens.accessToken}`);

    return withRequestTimeout(callerSignal, async (signal) => {
      let response = await this.fetcher(url, { ...init, headers, signal });
      signal.throwIfAborted();
      if (response.status === 401 && session && this.session === session) {
        // A request may get its 401 after another request has already rotated these tokens.
        if (session.tokens === sentTokens) await abortable(signal, () => this.refreshSession(session));

        if (this.session === session) {
          void response.body?.cancel().catch(() => undefined);
          const retryHeaders = new Headers(headers);
          retryHeaders.set("Authorization", `Bearer ${session.tokens.accessToken}`);
          response = await this.fetcher(url, { ...init, headers: retryHeaders, signal });
        }
      }

      signal.throwIfAborted();
      if (session && this.session !== session) throw new DOMException('The active session changed', 'AbortError');
      if (!response.ok) {
        const body = await readBody(response, url, this.allowedRedirectOrigin(response));
        if (isExplicitRevocation(response.status, body) && session && this.session === session) {
          this.revokeLocally(response.status === 401 ? 'unauthorized' : 'account-suspended');
        }
        throw new ApiError(response.status, body, parseRetryAfterMs(response.headers.get('retry-after')));
      }
      const result = await decode(response, url);
      if (session && this.session !== session) throw new DOMException('The active session changed', 'AbortError');
      if (/^\/api\/v1\/(?:auth\/config|health|healthz)$/.test(url.pathname.replace(/\/+$/, '')) &&
          result && typeof result === 'object' && 'canonical_origin' in result) {
        this.applyCanonicalOrigin((result as { canonical_origin?: unknown }).canonical_origin);
      }
      return result;
    });
  }

  private refreshSession(session: Session): Promise<void> {
    session.refresh ??= withRequestTimeout(undefined, (signal) => {
      const refresh = () => this.rotateTokens(session, signal);
      return this.persistSession && navigator.locks
        ? navigator.locks.request(`dailyos-session:${this.resolveUrl('').href}`, { signal }, refresh)
        : refresh();
    }).finally(() => {
      session.refresh = undefined;
    });
    return session.refresh;
  }

  private async rotateTokens(session: Session, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.session !== session) return;
    const stored = this.persistSession ? this.readSession() : null;
    if (stored && stored.refreshToken !== session.tokens.refreshToken &&
        (stored.userId || tokenClaims(stored.accessToken).sub) === this.getUserId()) {
      session.tokens = stored;
      return;
    }
    const refreshToken = session.tokens.refreshToken;
    const sessionId = this.getSessionId();
    if (sessionId && isAndroidCapacitor()) {
      const native = await getNativeSession(sessionId).catch(() => undefined);
      signal.throwIfAborted();
      if (this.session !== session) return;
      if (native?.accessToken && native.refreshToken && native.previousRefreshToken === refreshToken) {
        session.tokens = { accessToken: native.accessToken, refreshToken: native.refreshToken, userId: session.tokens.userId };
        this.saveSession();
        return;
      }
    }
    try {
      const tokens = await this.request<unknown>("/api/v1/auth/refresh", {
        method: "POST",
        auth: false,
        cache: "no-store",
        signal,
        json: { refresh_token: refreshToken },
      });
      if (this.session === session) {
        session.tokens = { ...parseTokens(tokens), userId: session.tokens.userId };
        this.saveSession();
      }
    } catch (error) {
      if (this.session === session && error instanceof ApiError &&
          (error.status === 401 || isExplicitRevocation(error.status, error.body))) {
        this.revokeLocally(error.status === 401 ? 'unauthorized' : 'account-suspended');
      }
      throw error;
    }
  }

  private readSession(): AuthTokens | null {
    try {
      const record = JSON.parse(readLocal(sessionKey) ?? 'null') as { server: string; tokens: AuthTokens } | null;
      if (record?.server !== this.resolveUrl('').href || !record.tokens.accessToken || !record.tokens.refreshToken) return null;
      return record.tokens;
    } catch { return null; }
  }

  private saveSession(): void {
    if (!this.persistSession) return;
    writeLocal(sessionKey, this.session
      ? JSON.stringify({ server: this.resolveUrl('').href, tokens: this.session.tokens })
      : null);
  }

  private handleStoredSession = (event: StorageEvent): void => {
    if (event.key !== sessionKey && event.key !== serverKey && event.key !== cloudCanonicalOriginKey && event.key !== null) return;
    const previousServer = this.getConfiguredBaseUrl();
    this.canonicalCloudOrigin = validateCanonicalCloudOrigin(readLocal(cloudCanonicalOriginKey)) ?? '';
    try { this.configuredBaseUrl = readStoredServer(); } catch { this.configuredBaseUrl = ''; }
    const tokens = this.readSession();
    if (previousServer === this.getConfiguredBaseUrl() && tokens && this.session &&
        (tokens.userId || tokenClaims(tokens.accessToken).sub) === this.getUserId()) {
      this.session.tokens = tokens;
      return;
    }
    this.session = tokens ? { tokens } : null;
    this.emitSession();
  };
}

export function resolveRuntimeBaseUrl(
  native: boolean,
  env: { readonly VITE_OFFICIAL_API_BASE?: string; readonly VITE_API_BASE_URL?: string } = {
    VITE_OFFICIAL_API_BASE: import.meta.env?.VITE_OFFICIAL_API_BASE,
    VITE_API_BASE_URL: import.meta.env?.VITE_API_BASE_URL,
  },
): string {
  if (!native) return '';
  return (env.VITE_OFFICIAL_API_BASE || env.VITE_API_BASE_URL || defaultOfficialCloudUrl).trim();
}

const nativeRuntime = isAndroidCapacitor() || isTauri();
const runtimeBaseUrl = resolveRuntimeBaseUrl(nativeRuntime);

const demoApiModule = import.meta.env.VITE_DEMO_MODE === 'true'
  ? import('../demo/demoApi')
  : null;

export const apiClient = new ApiClient(demoApiModule
  ? {
      baseUrl: '',
      fetch: (input, init) => demoApiModule.then(({ demoFetch }) => demoFetch(input, init)),
    }
  : { baseUrl: runtimeBaseUrl, restoreServerConfiguration: nativeRuntime, persistSession: true, localFirst: true });

const demoApiInitialized = demoApiModule
  ? demoApiModule.then(({ demoTokens }) => {
      if (!apiClient.getAccessToken()) apiClient.setTokens(demoTokens);
    })
  : Promise.resolve();

export function ensureApiClientReady(): Promise<void> {
  return demoApiInitialized;
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (headerValue === null || !headerValue.trim()) return undefined;
  const value = headerValue.trim();
  const isSeconds = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value);
  const delay = isSeconds ? Number(value) * 1000 : Date.parse(value) - Date.now();
  if (!Number.isFinite(delay)) return undefined;
  return Math.min(3_600_000, Math.max(0, delay));
}

export function isExplicitRevocation(status: number, body: unknown): boolean {
  if (status === 401) return true;
  if (status !== 403) return false;
  const codes = new Set(['ACCOUNT_BANNED', 'ACCOUNT_SUSPENDED', 'USER_BANNED', 'SESSION_REVOKED']);
  const matches = (value: unknown) => typeof value === 'string' && codes.has(value.trim().toUpperCase());
  const hasCode = (value: unknown): boolean => {
    if (matches(value)) return true;
    if (!value || typeof value !== 'object') return false;
    const record = value as Record<string, unknown>;
    return matches(record.code) || matches(record.error_code) ||
      (record.detail !== value && hasCode(record.detail));
  };
  return hasCode(body);
}
