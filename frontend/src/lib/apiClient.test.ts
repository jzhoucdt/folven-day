import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError, isExplicitRevocation, resolveRuntimeBaseUrl, validateCanonicalCloudOrigin } from './apiClient';
import { requestTimeoutMs } from './requestTimeout';

const baseUrl = 'https://daily.example.com';
const accessToken = `header.${btoa(JSON.stringify({ sid: 'current' }))}.signature`;
const tokens = { accessToken, refreshToken: 'refresh' };

describe('ApiClient network response guard', () => {
  it('rejects captive portal HTML without revoking the session', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('<!doctype html><title>Wi-Fi sign in</title>', {
      status: 200, headers: { 'content-type': 'text/html' },
    }));
    const client = new ApiClient({ baseUrl, tokens, fetch });
    await expect(client.request('/api/v1/sync/pull')).rejects.toMatchObject({ kind: 'captive_portal', status: 200 });
    expect(client.getAccessToken()).toBe(accessToken);
  });

  it('preserves session on HTML and empty maintenance responses while keeping structured 502 JSON errors', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('<html>Maintenance</html>', { status: 503, headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('', { status: 504 }))
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('<html>Maintenance</html>', { status: 502, headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: { code: 'CAPTCHA_UNAVAILABLE' } }), { status: 502, headers: { 'content-type': 'application/json' } }));
    const client = new ApiClient({ baseUrl, tokens, fetch });
    await expect(client.request('/api/test')).rejects.toMatchObject({ kind: 'server_unavailable', status: 503 });
    await expect(client.request('/api/test')).rejects.toMatchObject({ kind: 'server_unavailable', status: 504 });
    await expect(client.request('/api/test')).rejects.toMatchObject({ kind: 'server_unavailable', status: 502 });
    await expect(client.request('/api/test')).rejects.toMatchObject({ status: 502, body: { detail: { code: 'CAPTCHA_UNAVAILABLE' } } });
    expect(client.getAccessToken()).toBe(accessToken);
  });

  it('wraps truncated successful JSON and keeps raw transport errors classifiable', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('{"results":[', { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const client = new ApiClient({ baseUrl, tokens, fetch });
    await expect(client.request('/api/test')).rejects.toMatchObject({ kind: 'malformed_response', cause: expect.any(SyntaxError) });
    await expect(client.request('/api/test')).rejects.toThrow('Failed to fetch');
    expect(client.getAccessToken()).toBe(accessToken);
  });

  it('keeps the session on offline transport failures', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const client = new ApiClient({ baseUrl, tokens, fetch });
    await expect(client.request('/api/test')).rejects.toThrow('Failed to fetch');
    expect(client.getAccessToken()).toBe(accessToken);
  });
});

describe('ApiClient sync mode', () => {
  it.each([
    ['', 'cloud'],
    ['https://day.folven.cn', 'cloud'],
    ['https://daily.example.com/', 'cloud'],
    ['https://day.example.com', 'self-hosted'],
  ])('reports the active mode for the configured server %j', (server, mode) => {
    const client = new ApiClient({ baseUrl });
    client.setBaseUrl(server);
    expect(client.getSyncMode()).toBe('local');
    client.setTokens(tokens);
    expect(client.getSyncMode()).toBe(mode);
    client.setTokens(null);
    expect(client.getSyncMode()).toBe('local');
  });
});

describe('ApiClient server normalization', () => {
  it.each([
    ['192.168.1.10:8080', 'http://192.168.1.10:8080'],
    ['10.0.0.5:8000', 'http://10.0.0.5:8000'],
    ['172.16.0.2:8080', 'http://172.16.0.2:8080'],
    ['172.31.255.1:8080', 'http://172.31.255.1:8080'],
    ['172.15.0.1', 'https://172.15.0.1'],
    ['172.32.0.1', 'https://172.32.0.1'],
    ['127.0.0.1:8000', 'http://127.0.0.1:8000'],
    ['127.255.0.1:443', 'http://127.255.0.1:443'],
    ['localhost:8000', 'http://localhost:8000'],
    ['nas.local:8080', 'http://nas.local:8080'],
    ['NAS.LOCAL:8080/', 'http://nas.local:8080'],
    ['daily.example.com', 'https://daily.example.com'],
    ['192.168.1.10.example.com', 'https://192.168.1.10.example.com'],
    ['http://daily.example.com', 'http://daily.example.com'],
    ['https://192.168.1.10:8443', 'https://192.168.1.10:8443'],
    ['HTTPS://NAS.LOCAL', 'https://nas.local'],
  ])('normalizes %s to %s', (input, expected) => {
    const client = new ApiClient({ baseUrl });
    client.setBaseUrl(input);
    expect(client.getConfiguredBaseUrl()).toBe(expected);
  });

  it.each(['nas.local:8080/daily', '127.0.0.256', 'user@nas.local', 'nas.local?query', 'nas.local#hash'])(
    'rejects %s', input => {
      const client = new ApiClient({ baseUrl });
      expect(() => client.setBaseUrl(input)).toThrow(TypeError);
    },
  );
});

describe('ApiClient stored server configuration', () => {
  afterEach(() => localStorage.clear());

  it('can ignore a legacy browser server URL while restoring a same-origin session', () => {
    const sameOrigin = new URL('/', window.location.origin).href.replace(/\/$/, '');
    localStorage.setItem('dailyos-api-server', 'https://legacy.example.com');
    localStorage.setItem('dailyos-api-session', JSON.stringify({ server: `${sameOrigin}/`, tokens }));

    const client = new ApiClient({ persistSession: true, restoreServerConfiguration: false });

    expect(client.getConfiguredBaseUrl()).toBe('');
    expect(client.resolveUrl('/api/v1/auth/config').origin).toBe(window.location.origin);
    expect(client.getAccessToken()).toBe(tokens.accessToken);
  });
});

describe('public Folven ID discovery and auth in the local workspace', () => {
  it('allows only unauthenticated config read and pre-auth POST endpoints on the configured origin', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({ ok: true }));
    const client = new ApiClient({ baseUrl, fetch, localFirst: true });
    const options = { auth: false, allowLocal: true } as const;
    await expect(client.request('/api/id/config', options)).resolves.toEqual({ ok: true });
    expect(String(fetch.mock.calls[0]?.[0])).toBe(baseUrl + '/api/id/config');
    for (const path of ['/api/id/invites/validate', '/api/id/sms/send-code', '/api/id/register', '/api/id/login']) {
      await expect(client.request(path, { ...options, method: 'POST', json: {} })).resolves.toEqual({ ok: true });
      await expect(client.request(path, { ...options, method: 'GET' })).rejects.toHaveProperty('name', 'InvalidStateError');
      await expect(client.request(path, { method: 'POST', json: {} })).rejects.toHaveProperty('name', 'InvalidStateError');
    }
    await expect(client.request('/api/id/config', { ...options, method: 'POST' })).rejects.toHaveProperty('name', 'InvalidStateError');
    await expect(client.request('/api/id/config')).rejects.toHaveProperty('name', 'InvalidStateError');
    await expect(client.request('/api/id/account', options)).rejects.toHaveProperty('name', 'InvalidStateError');
    await expect(client.request('/api/id/account', { ...options, method: 'POST' })).rejects.toHaveProperty('name', 'InvalidStateError');
    expect(fetch).toHaveBeenCalledTimes(5);
  });
});

describe('managed-cloud canonical origin', () => {
  afterEach(() => localStorage.clear());

  it('uses the live desktop origin with the original cloud workspace key', () => {
    const client = new ApiClient({ baseUrl: 'https://daily.jzhou.zj.cn', tokens: { ...tokens, userId: 'user-1' } });
    expect(client.getOfficialBaseUrl()).toBe('https://daily.jzhou.zj.cn');
    expect(client.getWorkspaceKey()).toBe(JSON.stringify(['https://day.folven.cn', 'user-1']));
  });

  it.each([
    ['/api/v1/auth/config', 'https://day.folven.cn'],
    ['/api/v1/health/', 'https://cloud.folven.cn'],
  ])('migrates from %s to %s and preserves the managed workspace', async (path, canonicalOrigin) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
      Response.json({ canonical_origin: canonicalOrigin }));
    const client = new ApiClient({ baseUrl: 'https://day.folven.cn', fetch, persistSession: true });
    client.setTokens({ ...tokens, userId: 'user-1' });
    const workspaceKey = client.getWorkspaceKey();

    await client.request(path);

    expect(client.getConfiguredBaseUrl()).toBe(canonicalOrigin);
    expect(client.getOfficialBaseUrl()).toBe(canonicalOrigin);
    expect(client.getSyncMode()).toBe('cloud');
    expect(client.getWorkspaceKey()).toBe(workspaceKey);
    expect(client.getAccessToken()).toBe(accessToken);
    expect(localStorage.getItem('dailyos-cloud-canonical-origin')).toBe(canonicalOrigin);
    expect(localStorage.getItem('dailyos-api-session')).toContain(accessToken);
    await client.request('/api/v1/me');
    expect(String(fetch.mock.calls[1]?.[0])).toBe(`${canonicalOrigin}/api/v1/me`);
    expect(client.resolveUrl('/api/v1/sync/ws').origin).toBe(canonicalOrigin);
  });

  it.each([
    ['https://day.folven.cn', 'https://day.folven.cn'],
    ['https://cloud.folven.cn:443', 'https://cloud.folven.cn'],
    ['https://folven.cn', 'https://folven.cn'],
  ])('accepts canonical origin %s as %s', (candidate, expected) => {
    expect(validateCanonicalCloudOrigin(candidate)).toBe(expected);
  });

  it.each([
    'http://day.folven.cn', 'https://evil.com', 'https://evil.zj.cn',
    'https://notfolven.cn', 'https://day.folven.cn/api', 'https://day.folven.cn?x=1',
    'https://user:pass@day.folven.cn',
  ])('rejects canonical origin %s', (candidate) => {
    expect(validateCanonicalCloudOrigin(candidate)).toBeNull();
  });

  it.each(['/api/v1/auth/config', '/api/v1/health'])('ignores canonical origin for a self-hosted server on %s', async (path) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
      Response.json({ canonical_origin: 'https://day.folven.cn' }));
    const client = new ApiClient({ fetch, persistSession: true });
    client.setBaseUrl('https://day.example.com');
    client.setTokens(tokens);

    await client.request(path);

    expect(client.getConfiguredBaseUrl()).toBe('https://day.example.com');
    expect(client.getSyncMode()).toBe('self-hosted');
    expect(localStorage.getItem('dailyos-cloud-canonical-origin')).toBeNull();
  });
});

describe('ApiClient request lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('times out a response whose body never finishes', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(new ReadableStream()));
    const client = new ApiClient({ baseUrl, fetch });
    const result = expect(client.request('/test')).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(requestTimeoutMs);
    await result;
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('forwards caller abort even if the transport stays pending', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(new Promise(() => {}));
    const client = new ApiClient({ baseUrl, fetch });
    const caller = new AbortController();
    const result = expect(client.request('/test', { signal: caller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    caller.abort();
    await result;
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('bounds a stalled token refresh and permits a later retry', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: 'new-access', refresh_token: 'new-refresh' }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const client = new ApiClient({ baseUrl, fetch, tokens });
    const result = expect(client.request('/test')).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(requestTimeoutMs);
    await result;
    expect(String(fetch.mock.calls[1]?.[0])).toBe(`${baseUrl}/api/v1/auth/refresh`);
    expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    await expect(client.request('/test')).resolves.toEqual({ ok: true });
    expect(client.getRefreshToken()).toBe('new-refresh');
  });

  it('clears persisted session credentials only when revoking the current device', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = new ApiClient({ baseUrl, fetch, tokens, persistSession: true });
    await client.revokeSession('other');
    expect(client.getAccessToken()).toBe(accessToken);
    expect(localStorage.getItem('dailyos-api-session')).toContain(accessToken);
    await client.revokeSession();
    expect(fetch.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([
      [`${baseUrl}/api/v1/auth/sessions/other`, 'DELETE'],
      [`${baseUrl}/api/v1/auth/sessions/current`, 'DELETE'],
    ]);
    expect(client.getAccessToken()).toBeUndefined();
    expect(localStorage.getItem('dailyos-api-session')).toBeNull();
  });

  it('revokes other sessions without clearing current credentials', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ revoked_count: 2 }));
    const client = new ApiClient({ baseUrl, fetch, tokens, persistSession: true });
    await expect(client.revokeOtherSessions()).resolves.toEqual({ revoked_count: 2 });
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe(`${baseUrl}/api/v1/auth/sessions/revoke-others`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${accessToken}`);
    expect(client.getAccessToken()).toBe(accessToken);
  });

  it.each(['ACCOUNT_BANNED', 'ACCOUNT_SUSPENDED', 'USER_BANNED', 'SESSION_REVOKED'])(
    'clears local credentials for explicit %s revocation', async (code) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ code }, { status: 403 }));
    const client = new ApiClient({ baseUrl, fetch, tokens, persistSession: true });
    const revoked = vi.fn();
    client.subscribeRevocation(revoked);

    await expect(client.request('/api/v1/me')).rejects.toMatchObject({ status: 403 });

    expect(client.getAccessToken()).toBeUndefined();
    expect(localStorage.getItem('dailyos-api-session')).toBeNull();
    expect(revoked).toHaveBeenCalledExactlyOnceWith('account-suspended');
  });

  it.each([
    { code: 'ENTITLEMENT_DISABLED' },
    'Cloud sync disabled',
    'Account is disabled',
    { detail: { code: 'ENTITLEMENT_DISABLED', message: 'Cloud sync disabled' } },
    { detail: 'quota exceeded' },
  ])('preserves credentials for non-revocation 403 payload %j', async (body) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(body, { status: 403 }));
    const client = new ApiClient({ baseUrl, fetch, tokens, persistSession: true });
    const storedBefore = localStorage.getItem('dailyos-api-session');
    const revoked = vi.fn();
    client.subscribeRevocation(revoked);
    await expect(client.request('/api/v1/me')).rejects.toBeInstanceOf(ApiError);
    expect(client.getAccessToken()).toBe(accessToken);
    expect(localStorage.getItem('dailyos-api-session')).toBe(storedBefore);
    expect(revoked).not.toHaveBeenCalled();
  });

  it('does not revoke on entitlement refresh 403 and revokes on account-ban refresh 403', async () => {
    const entitlementFetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: 'ENTITLEMENT_DISABLED' }, { status: 403 }));
    const entitlementClient = new ApiClient({ baseUrl, fetch: entitlementFetch, tokens, persistSession: true });
    await expect(entitlementClient.request('/api/v1/me')).rejects.toBeInstanceOf(ApiError);
    expect(entitlementClient.getAccessToken()).toBe(accessToken);
    expect(localStorage.getItem('dailyos-api-session')).toContain(accessToken);

    const bannedFetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ detail: { error_code: 'ACCOUNT_BANNED' } }, { status: 403 }));
    const bannedClient = new ApiClient({ baseUrl, fetch: bannedFetch, tokens, persistSession: true });
    await expect(bannedClient.request('/api/v1/me')).rejects.toBeInstanceOf(ApiError);
    expect(bannedClient.getAccessToken()).toBeUndefined();
    expect(localStorage.getItem('dailyos-api-session')).toBeNull();
  });

  it('parses numeric and HTTP-date Retry-After values', async () => {
    const numericFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response('slow', { status: 429, headers: { 'Retry-After': '1.5' } }),
    );
    const numericClient = new ApiClient({ baseUrl, fetch: numericFetch });
    await expect(numericClient.request('/test')).rejects.toMatchObject({ retryAfterMs: 1500 });

    const target = Date.now() + 10_000;
    const dateFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response('slow', { status: 429, headers: { 'Retry-After': new Date(target).toUTCString() } }),
    );
    const dateClient = new ApiClient({ baseUrl, fetch: dateFetch });
    await expect(dateClient.request('/test')).rejects.toSatisfy((error: unknown) =>
      error instanceof ApiError && typeof error.retryAfterMs === 'number' && error.retryAfterMs > 0 && error.retryAfterMs <= 10_000);
  });
});

describe('explicit revocation codes', () => {
  it('matches only exact top-level or nested revocation codes', () => {
    for (const code of ['ACCOUNT_BANNED', 'ACCOUNT_SUSPENDED', 'USER_BANNED', 'SESSION_REVOKED']) {
      expect(isExplicitRevocation(403, { detail: { error_code: code.toLowerCase() } })).toBe(true);
    }
    for (const body of ['Cloud sync disabled', 'Account is disabled', { code: 'ENTITLEMENT_DISABLED' },
      { detail: { code: 'ENTITLEMENT_DISABLED', message: 'Cloud sync disabled' } }]) {
      expect(isExplicitRevocation(403, body)).toBe(false);
    }
    expect(isExplicitRevocation(401, undefined)).toBe(true);
    expect(isExplicitRevocation(402, { code: 'ACCOUNT_BANNED' })).toBe(false);
  });
});

describe('resolveRuntimeBaseUrl', () => {
  it('defaults both Android and desktop native runtimes to the live official cloud origin', () => {
    expect(resolveRuntimeBaseUrl(true, {})).toBe('https://daily.jzhou.zj.cn');
    expect(resolveRuntimeBaseUrl(false, {})).toBe('');
  });

  it('prefers explicit official or API base overrides when provided', () => {
    expect(resolveRuntimeBaseUrl(true, {
      VITE_OFFICIAL_API_BASE: ' https://day.folven.cn ',
      VITE_API_BASE_URL: 'https://other.example.com',
    })).toBe('https://day.folven.cn');
    expect(resolveRuntimeBaseUrl(true, {
      VITE_API_BASE_URL: 'https://other.example.com',
    })).toBe('https://other.example.com');
  });
});
