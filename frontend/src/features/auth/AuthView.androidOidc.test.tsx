import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { AuthView } from './AuthView';
import { OidcSignIn } from './OidcSignIn';
import { useOidcCallback } from './useOidcCallback';
import * as authSession from './authSession';

const mocks = vi.hoisted(() => ({ baseUrl: 'https://daily.example.test/', request: vi.fn(), setTokens: vi.fn() }));
const listeners = new Map<string, (payload?: Record<string, unknown>) => void>();
let pendingCallback: Record<string, unknown> | null = null;
const startAuth = vi.fn<(options: { url: string }) => Promise<{ launched: boolean }>>(async () => ({ launched: true }));
const consumePendingCallback = vi.fn(async () => {
  if (!pendingCallback) return { pending: false };
  const value = { pending: true, ...pendingCallback }; pendingCallback = null; return value;
});
const cancelAuth = vi.fn(async () => undefined);
const addListener = vi.fn(async (event: string, callback: (payload?: Record<string, unknown>) => void) => {
  listeners.set(event, callback); return { remove: () => { if (listeners.get(event) === callback) listeners.delete(event); } };
});
const plugin = { startAuth, consumePendingCallback, cancelAuth, addListener };

vi.mock('../../runtime', () => ({
  apiClient: {
    request: mocks.request,
    setTokens: mocks.setTokens,
    isNative: () => true,
    getOfficialBaseUrl: () => mocks.baseUrl,
    setBaseUrl: (server: string) => { mocks.baseUrl = server || 'https://daily.example.test/'; },
    resolveUrl: (path: string) => new URL(path, mocks.baseUrl),
  },
}));

const provider = { enabled: true, display_name: 'Folven ID' };
const result = { access_token: 'access', refresh_token: 'refresh', user: { id: 'user' } };
const storageKey = 'dailyos.android_oidc_pending';

function CallbackConsumer() {
  const callback = useOidcCallback();
  return <>{callback.pending && <span>pending</span>}{callback.error && <div role="alert">{callback.error}</div>}</>;
}

describe('Android OIDC sign-in', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    window.history.replaceState(null, '', '/');
    localStorage.clear();
    mocks.baseUrl = 'https://daily.example.test/';
    mocks.request.mockReset().mockImplementation(async (path: string) => {
      if (path === '/api/v1/auth/config') return { auth_mode: 'oidc', signup_mode: 'closed', local_login_enabled: false, oidc: provider };
      if (path === '/api/v1/auth/oidc/exchange') return result;
      throw new Error(`Unexpected request ${path}`);
    });
    mocks.setTokens.mockReset();
    startAuth.mockClear(); consumePendingCallback.mockClear(); cancelAuth.mockClear(); addListener.mockClear();
    listeners.clear(); pendingCallback = null;
    vi.stubGlobal('Capacitor', { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { OidcBrowser: plugin } });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup(); window.history.replaceState(null, '', '/'); localStorage.clear();
    listeners.clear(); pendingCallback = null; vi.unstubAllGlobals(); vi.restoreAllMocks();
  });

  it('renders a button and launches with a valid state, S256 challenge, and trimmed invite', async () => {
    const { container } = render(<AuthView />);
    const button = await screen.findByRole('button', { name: /Folven ID/ });
    expect(button.getAttribute('type')).toBe('button');
    expect(container.querySelector('a[href*="oidc/login"]')).toBeNull();
    fireEvent.click(button);
    await vi.waitFor(() => expect(startAuth).toHaveBeenCalledOnce());
    const startedUrl = new URL(startAuth.mock.calls[0]![0].url);
    const state = startedUrl.searchParams.get('desktop_state')!;
    const challenge = startedUrl.searchParams.get('desktop_challenge')!;
    const pending = JSON.parse(localStorage.getItem(storageKey)!);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier)));
    const expected = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    expect(startedUrl.searchParams.get('desktop_redirect')).toBe('folvenday://oidc/callback');
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(expected);
    expect(startedUrl.searchParams.get('invite')).toBeNull();
  });

  it('exchanges a matching callback with the persisted verifier and stores the session', async () => {
    const store = vi.spyOn(authSession, 'storeAuthSession'); const authenticated = vi.fn();
    render(<OidcSignIn server="https://daily.example.test" disabled={false} discoveredProvider={provider} onAuthenticated={authenticated} inviteCode=" INVITE " />);
    fireEvent.click(await screen.findByRole('button', { name: /Folven ID/ }));
    await vi.waitFor(() => expect(startAuth).toHaveBeenCalledOnce());
    const loginUrl = new URL(startAuth.mock.calls[0]![0].url);
    const state = loginUrl.searchParams.get('desktop_state')!;
    const verifier = JSON.parse(localStorage.getItem(storageKey)!).verifier;
    expect(loginUrl.searchParams.get('invite')).toBe('INVITE');
    pendingCallback = { code: 'native-code', state };
    await act(async () => listeners.get('oidcCallback')?.({ code: 'native-code', state }));
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/oidc/exchange', expect.objectContaining({
      method: 'POST', credentials: 'omit', json: expect.objectContaining({ code: 'native-code', desktop_verifier: verifier, platform: 'android' }),
    })));
    expect(store).toHaveBeenCalledWith(result);
    expect(authenticated).toHaveBeenCalledOnce();
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(pendingCallback).toBeNull();
  });

  it('rejects mismatched state and displays an alert without exchange', async () => {
    render(<AuthView />);
    fireEvent.click(await screen.findByRole('button', { name: /Folven ID/ }));
    await vi.waitFor(() => expect(startAuth).toHaveBeenCalledOnce());
    await act(async () => listeners.get('oidcCallback')?.({ code: 'code', state: 'wrong-state' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(mocks.request).not.toHaveBeenCalledWith('/api/v1/auth/oidc/exchange', expect.anything());
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it('shows localized provider errors without exchanging', async () => {
    render(<AuthView />);
    fireEvent.click(await screen.findByRole('button', { name: /Folven ID/ }));
    await vi.waitFor(() => expect(startAuth).toHaveBeenCalledOnce());
    const state = new URL(startAuth.mock.calls[0]![0].url).searchParams.get('desktop_state');
    await act(async () => listeners.get('oidcCallback')?.({ error: 'invite_invalid', state }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(mocks.request).not.toHaveBeenCalledWith('/api/v1/auth/oidc/exchange', expect.anything());
  });

  it('treats browser resume without a callback as cancellation after the grace period', async () => {
    render(<OidcSignIn server="https://daily.example.test" disabled={false} discoveredProvider={provider} />);
    fireEvent.click(screen.getByRole('button', { name: /Folven ID/ }));
    await vi.waitFor(() => expect(startAuth).toHaveBeenCalledOnce());
    expect(localStorage.getItem(storageKey)).not.toBeNull();
    vi.useFakeTimers();
    try {
      await act(async () => {
        const onBrowserResumed = listeners.get('browserResumed');
        expect(onBrowserResumed).toBeDefined();
        onBrowserResumed?.();
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(localStorage.getItem(storageKey)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers a cold-start callback with the persisted PKCE verifier', async () => {
    const store = vi.spyOn(authSession, 'storeAuthSession');
    localStorage.setItem(storageKey, JSON.stringify({ serverBaseUrl: 'https://daily.example.test/', state: 'persisted-state', verifier: 'v'.repeat(43), createdAt: Date.now() }));
    pendingCallback = { code: 'cold-code', state: 'persisted-state' };
    render(<CallbackConsumer />);
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/oidc/exchange', expect.objectContaining({
      credentials: 'omit', json: expect.objectContaining({ code: 'cold-code', desktop_verifier: 'v'.repeat(43), platform: 'android' }),
    })));
    await vi.waitFor(() => expect(store).toHaveBeenCalledWith(result, undefined));
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it('cancels a pending attempt on server change and ignores its callback', async () => {
    const authenticated = vi.fn(); const pendingChange = vi.fn();
    const props = { disabled: false, discoveredProvider: provider, onAuthenticated: authenticated, onPendingChange: pendingChange };
    const { rerender } = render(<OidcSignIn server="https://daily.example.test" {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Folven ID/ }));
    await vi.waitFor(() => expect(startAuth).toHaveBeenCalledOnce());
    const state = new URL(startAuth.mock.calls[0]![0].url).searchParams.get('desktop_state');
    rerender(<OidcSignIn server="https://other.example.test" {...props} />);
    await vi.waitFor(() => expect(cancelAuth).toHaveBeenCalledOnce());
    await act(async () => listeners.get('oidcCallback')?.({ code: 'stale', state }));
    expect(mocks.request).not.toHaveBeenCalledWith('/api/v1/auth/oidc/exchange', expect.anything());
    expect(authenticated).not.toHaveBeenCalled();
  });
});
