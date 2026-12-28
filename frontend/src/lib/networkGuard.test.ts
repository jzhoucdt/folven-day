import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../i18n';
import {
  classifyNetworkError, detectCaptivePortal, formatNetworkError, NetworkGuardError,
  validateAuthConfigResponse, validateHealthResponse, validateSyncPullResponse, validateSyncPushResponse,
} from './networkGuard';

afterEach(() => useI18nStore.getState().setLanguage('system'));

describe('network guard classification and messages', () => {
  it('detects HTML captive portals and unexpected cross-origin redirects', () => {
    expect(detectCaptivePortal(new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }), 'https://api.example.test/v1')).toBe(true);
    const redirectedHtml = { status: 200, headers: new Headers({ 'content-type': 'text/html' }), redirected: true, url: 'https://portal.test/login' } as Response;
    expect(detectCaptivePortal(redirectedHtml, 'https://api.example.test/v1')).toBe(true);
    expect(detectCaptivePortal(redirectedHtml, 'https://api.example.test/v1', 'https://portal.test')).toBe(true);
    const redirectedPlain = { status: 200, headers: new Headers({ 'content-type': 'text/plain' }), redirected: true, url: 'https://portal.test/login' } as Response;
    expect(detectCaptivePortal(redirectedPlain, 'https://api.example.test/v1')).toBe(true);
    expect(detectCaptivePortal(redirectedPlain, 'https://api.example.test/v1', 'https://portal.test')).toBe(false);
    expect(detectCaptivePortal(new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }), 'https://api.example.test/v1')).toBe(false);
    expect(detectCaptivePortal(new Response(null, { status: 204 }), 'https://api.example.test/v1')).toBe(false);
  });

  it('formats all guard kinds in Chinese and English', () => {
    const expected = {
      captive_portal: 'This network requires web sign-in (such as campus or hotel Wi-Fi). Your schedule is safely saved locally.',
      server_unavailable: 'The server is briefly under maintenance. Your data is safely kept locally and will retry automatically.',
      malformed_response: 'Received an unexpected network response. Your local data is safe—please try again shortly.',
      offline: 'You are currently offline. Your changes are safely saved locally.',
      timeout: 'The request timed out. Your changes are safely saved locally—please try again.',
      aborted: 'The request was cancelled. Your local data is unaffected.',
    } as const;
    for (const [kind, english] of Object.entries(expected) as [keyof typeof expected, string][]) {
      const error = new NetworkGuardError(kind);
      expect(classifyNetworkError(error)).toBe(kind);
      expect(error.retryable).toBe(kind !== 'aborted');
      useI18nStore.getState().setLanguage('en-US');
      expect(formatNetworkError(error)).toBe(english);
      useI18nStore.getState().setLanguage('zh-CN');
      expect(formatNetworkError(error)).toContain('本地');
    }
  });

  it('classifies transport, timeout, abort, syntax, and gateway errors', () => {
    for (const message of ['Failed to fetch', 'NetworkError when attempting to fetch resource', 'Load failed', 'fetch failed', 'Connection lost']) {
      expect(classifyNetworkError(new TypeError(message))).toBe('offline');
      expect(formatNetworkError(new TypeError(message))).toBeTruthy();
    }
    expect(classifyNetworkError(new SyntaxError("Unexpected token '<'"))).toBe('malformed_response');
    expect(classifyNetworkError({ status: 502, body: '<!doctype html><title>Service temporarily unavailable</title>' })).toBe('server_unavailable');
    expect(classifyNetworkError({ status: 503, body: undefined })).toBe('server_unavailable');
    expect(classifyNetworkError({ status: 502, body: { detail: { code: 'CAPTCHA_UNAVAILABLE' } } })).toBeNull();
    expect(classifyNetworkError(new DOMException('timed out', 'TimeoutError'))).toBe('timeout');
    expect(classifyNetworkError(new DOMException('cancelled', 'AbortError'))).toBe('aborted');
  });
});

describe('network response boundary validators', () => {
  it('accepts legacy sparse auth and health objects while sanitizing optional fields', () => {
    expect(validateAuthConfigResponse({ allow_signup: false, canonical_origin: 'https://daily.jzhou.zj.cn', needs_setup: 'yes', version: 123 })).toEqual({ allow_signup: false, canonical_origin: 'https://daily.jzhou.zj.cn' });
    expect(validateAuthConfigResponse({})).toEqual({});
    expect(validateHealthResponse({ version: '1.0.0', count: 'old-server-field' })).toEqual({ version: '1.0.0', count: 'old-server-field' });
    expect(validateHealthResponse({})).toEqual({});
    expect(() => validateAuthConfigResponse(null)).toThrow(NetworkGuardError);
    expect(() => validateHealthResponse([])).toThrow(NetworkGuardError);
  });

  it('preserves valid OIDC config and drops fields with unexpected types', () => {
    const oidcConfig = { auth_mode: 'oidc', local_login_enabled: false, oidc: { enabled: true, display_name: 'Folven ID' } };
    expect(validateAuthConfigResponse(oidcConfig)).toEqual(oidcConfig);
    expect(validateAuthConfigResponse({ auth_mode: 'password', local_login_enabled: 'false', oidc: [] })).toEqual({ auth_mode: 'password' });
  });

  it('requires sync arrays and validates optional cursors and flags safely', () => {
    expect(validateSyncPullResponse({ changes: [], last_seq: 3, has_more: false })).toMatchObject({ changes: [], lastSeq: 3, hasMore: false });
    expect(validateSyncPullResponse({ changes: [], latest_seq: 5 })).toMatchObject({ changes: [], lastSeq: 5 });
    expect(validateSyncPullResponse({ changes: [] })).toEqual({ changes: [] });
    expect(validateSyncPushResponse({ results: [], last_seq: 8 })).toMatchObject({ results: [], lastSeq: 8 });
    expect(validateSyncPushResponse({ results: [] })).toEqual({ results: [] });
    for (const bad of [null, {}, { changes: null }, { changes: [], lastSeq: -1 }, { changes: [], hasMore: 'yes' }]) {
      expect(() => validateSyncPullResponse(bad)).toThrow(NetworkGuardError);
    }
    for (const bad of [null, {}, { results: null }, { results: [], last_seq: '9' }]) {
      expect(() => validateSyncPushResponse(bad)).toThrow(NetworkGuardError);
    }
  });
});
