import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowControls } from '../../components/WindowControls';
import { useI18nStore } from '../../i18n';
import { getWindowsTitlebarWindow, setTauriDesktopWindow, type DesktopOidcCallback } from '../../native/tauriBridge';
import { AuthView } from './AuthView';
import { OidcSignIn } from './OidcSignIn';
import * as authSession from './authSession';

const mocks = vi.hoisted(() => ({
  cloud: 'https://daily.jzhou.zj.cn',
  baseUrl: '',
  request: vi.fn(),
  setTokens: vi.fn(),
}));

vi.mock('../../lib/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/apiClient')>(),
  apiClient: {
    request: mocks.request,
    setTokens: mocks.setTokens,
    isNative: () => true,
    getOfficialBaseUrl: () => mocks.cloud,
    setBaseUrl: (server: string) => { mocks.baseUrl = server || mocks.cloud; },
    resolveUrl: (path: string) => new URL(path, mocks.baseUrl),
  },
}));

const provider = { enabled: true, display_name: 'Folven ID' };
const oidcLabel = '使用 织野账号 · Folven ID 登录';
const loginResult = { access_token: 'a', refresh_token: 'r', user: { id: 'sso-user' } };
const callback = { code: 'desktop-code', desktopVerifier: 'v'.repeat(43), cancelled: false };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

function installDesktop() {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  const invoke = vi.fn<(command: string) => Promise<DesktopOidcCallback | undefined>>();
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  return invoke;
}

function DesktopSignIn({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [open, setOpen] = useState(true);
  return <>
    <WindowControls />
    {open && <AuthView onClose={() => setOpen(false)} onAuthenticated={() => { onAuthenticated(); setOpen(false); }} />}
  </>;
}

describe('Desktop OIDC sign-in', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    window.history.replaceState(null, '', '/desktop.html');
    mocks.baseUrl = mocks.cloud;
    mocks.request.mockReset();
    mocks.setTokens.mockReset();
    mocks.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/auth/config') {
        return mocks.baseUrl === mocks.cloud
          ? {
            auth_mode: 'oidc', signup_mode: 'closed', local_login_enabled: false, needs_setup: false,
            provider: 'none', enabled: false, oidc: provider,
          }
          : { auth_mode: 'password', signup_mode: 'closed', provider: 'none', oidc: { ...provider, enabled: false } };
      }
      if (path === '/api/v1/auth/oidc/exchange') return loginResult;
      throw new Error(`Unexpected request for ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
    setTauriDesktopWindow(undefined);
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses the system browser and keeps the desktop page and window controls through sign-in', async () => {
    const invoke = installDesktop();
    const browser = deferred<DesktopOidcCallback>();
    invoke.mockImplementation((command) => command === 'start_desktop_oidc_login' ? browser.promise : Promise.resolve(undefined));
    const desktopWindow = {
      minimize: vi.fn().mockResolvedValue(undefined), toggleMaximize: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined), isMaximized: vi.fn().mockResolvedValue(false),
      onResized: vi.fn().mockResolvedValue(() => undefined),
    };
    setTauriDesktopWindow(desktopWindow);
    const storeSession = vi.spyOn(authSession, 'storeAuthSession');
    const authenticated = vi.fn();
    const desktopLocation = window.location.href;
    render(<DesktopSignIn onAuthenticated={authenticated} />);

    const titlebar = screen.getByRole('group', { name: '窗口控制' });
    expect(getWindowsTitlebarWindow()).toBe(desktopWindow);
    const button = await screen.findByRole('button', { name: oidcLabel });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(screen.queryByRole('link', { name: oidcLabel })).toBeNull();
    fireEvent.click(button);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('start_desktop_oidc_login', {
      serverBaseUrl: `${mocks.cloud}/`, inviteCode: '',
    });
    expect(button.textContent).toBe('请在浏览器中完成登录…');
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(window.location.href).toBe(desktopLocation);
    expect(getWindowsTitlebarWindow()).toBe(desktopWindow);

    await act(async () => browser.resolve(callback));
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/oidc/exchange', expect.objectContaining({
      method: 'POST', auth: false, credentials: 'omit',
      json: {
        code: callback.code, desktop_verifier: callback.desktopVerifier, platform: 'windows',
        device_name: 'DailyOS Desktop (Windows)', client_id: localStorage.getItem('dailyos.client_id'),
      },
    }));
    expect(storeSession).toHaveBeenCalledExactlyOnceWith(loginResult);
    expect(mocks.setTokens).toHaveBeenCalledExactlyOnceWith({ accessToken: 'a', refreshToken: 'r', userId: 'sso-user' });
    expect(authenticated).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.href).toBe(desktopLocation);
    expect(getWindowsTitlebarWindow()).toBe(desktopWindow);
    expect(screen.getByRole('group', { name: '窗口控制' })).toBe(titlebar);
    fireEvent.click(within(titlebar).getByRole('button', { name: '最小化' }));
    expect(desktopWindow.minimize).toHaveBeenCalledOnce();
  });

  it('shows only OIDC and the server toggle on the official cloud and loads the self-hosted password form', async () => {
    installDesktop();
    const { container } = render(<AuthView />);
    const primary = await screen.findByRole('button', { name: oidcLabel });
    const form = primary.closest('form')!;
    const switchServer = within(form).getByRole('button', { name: '使用自托管服务器' });
    expect(within(form).getAllByRole('button')).toEqual([primary, switchServer]);
    expect(primary.classList.contains('bg-[color:var(--fv-accent-fill)]')).toBe(true);
    expect(primary.parentElement).toBe(form);
    expect(form.querySelector('input, button[type=submit], #aliyun-captcha-element, iframe')).toBeNull();
    expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['/api/v1/auth/config']);

    fireEvent.click(switchServer);
    fireEvent.change(screen.getByLabelText('服务器地址'), { target: { value: 'https://day.example.com' } });
    fireEvent.submit(form);
    await screen.findByLabelText('密码');
    expect(container.querySelector('input[autocomplete=username]')).toBeTruthy();
    expect(container.querySelector('input[autocomplete=current-password]')).toBeTruthy();
    expect(within(form).getByRole('button', { name: '登录' }).getAttribute('type')).toBe('submit');
    expect(screen.queryByRole('button', { name: oidcLabel })).toBeNull();
  });

  it.each(['invite', 'open'] as const)('uses only the invite input when OIDC signup mode is %s', async (signup_mode) => {
    const invoke = installDesktop();
    invoke.mockResolvedValue({ cancelled: true, desktopVerifier: '' });
    mocks.request.mockResolvedValue({ auth_mode: 'oidc', signup_mode, local_login_enabled: false, oidc: provider });
    window.history.replaceState(null, '', '/desktop.html?invite=INVITE');
    const { container } = render(<AuthView />);
    const primary = await screen.findByRole('button', { name: oidcLabel });
    const fields = container.querySelectorAll('input');
    expect(fields).toHaveLength(signup_mode === 'invite' ? 1 : 0);
    if (signup_mode === 'invite') {
      expect(fields[0]).toMatchObject({ name: 'invite_code', value: 'INVITE' });
      await act(async () => fireEvent.click(primary));
      expect(invoke).toHaveBeenCalledExactlyOnceWith('start_desktop_oidc_login', {
        serverBaseUrl: `${mocks.cloud}/`, inviteCode: 'INVITE',
      });
      expect(screen.queryByRole('alert')).toBeNull();
      expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['/api/v1/auth/config']);
    }
  });

  it('shows the localized loopback error without exchanging a code', async () => {
    const invoke = installDesktop();
    invoke.mockResolvedValue({ error: 'invite_invalid', desktopVerifier: callback.desktopVerifier, cancelled: false });
    render(<AuthView />);
    fireEvent.click(await screen.findByRole('button', { name: oidcLabel }));
    expect((await screen.findByRole('alert')).textContent).toBe('此邀请码无效或已无法使用。');
    expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['/api/v1/auth/config']);
    expect(mocks.setTokens).not.toHaveBeenCalled();
  });

  it('cancels the listener on a server change and ignores the earlier callback', async () => {
    const invoke = installDesktop();
    const browser = deferred<DesktopOidcCallback>();
    invoke.mockImplementation((command) => command === 'start_desktop_oidc_login' ? browser.promise : Promise.resolve(undefined));
    const onPendingChange = vi.fn();
    const onAuthenticated = vi.fn();
    const props = { disabled: false, discoveredProvider: provider, onPendingChange, onAuthenticated };
    const { rerender } = render(<OidcSignIn server={mocks.cloud} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: oidcLabel }));
    mocks.baseUrl = 'https://day.example.com';
    rerender(<OidcSignIn server={mocks.baseUrl} {...props} />);
    expect(invoke).toHaveBeenLastCalledWith('cancel_desktop_oidc_login', undefined);
    await act(async () => browser.resolve(callback));
    expect(onPendingChange.mock.calls).toEqual([[true], [false]]);
    expect(screen.getByRole('button', { name: oidcLabel })).toBeTruthy();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it('aborts the exchange when the sign-in view closes', async () => {
    installDesktop().mockResolvedValue(callback);
    const exchange = deferred<typeof loginResult>();
    mocks.request.mockReturnValue(exchange.promise);
    const onAuthenticated = vi.fn();
    const { unmount } = render(<OidcSignIn disabled={false} server={mocks.cloud} discoveredProvider={provider}
      onAuthenticated={onAuthenticated} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: oidcLabel })));
    const [path, options] = mocks.request.mock.calls[0]!;
    expect(path).toBe('/api/v1/auth/oidc/exchange');
    unmount();
    expect(options.signal.aborted).toBe(true);
    await act(async () => exchange.resolve(loginResult));
    expect(mocks.setTokens).not.toHaveBeenCalled();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });
});
