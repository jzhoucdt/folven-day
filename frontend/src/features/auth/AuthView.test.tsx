import { act, StrictMode } from 'react';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { fireEvent } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore, type MessageKey } from '../../i18n';
import { enUS } from '../../i18n/en-US';
import { ApiError } from '../../lib/apiClient';
import postcss from 'postcss';

const mocks = vi.hoisted(() => ({ request: vi.fn(), setBaseUrl: vi.fn(), setTokens: vi.fn(), enabled: false, native: false }));

vi.mock('../../runtime', () => ({
  apiClient: {
    request: mocks.request,
    resolveUrl: (path: string) => new URL(path, window.location.origin),
    isNative: () => mocks.native,
    getOfficialBaseUrl: () => 'https://daily.jzhou.zj.cn',
    setBaseUrl: mocks.setBaseUrl,
    setTokens: mocks.setTokens,
  },
}));

import { AuthView } from './AuthView';
import type { CaptchaOutcome } from './useAliyunCaptcha';
import { useOidcCallback } from './useOidcCallback';

function AuthViewWithCallback() {
  const { error, pending } = useOidcCallback();
  return <AuthView oidcError={error} oidcPending={pending} />;
}

describe('AuthView single sign-on', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('zh-CN');
    window.history.replaceState(null, '', '/');
    mocks.request.mockReset();
    mocks.setBaseUrl.mockReset();
    mocks.setTokens.mockReset();
    mocks.enabled = false;
    mocks.native = false;
    mocks.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/config')) return { auth_mode: 'password', allow_signup: true, signup_mode: 'invite', provider: 'none' };
      if (path.endsWith('/providers')) return { oidc: { enabled: mocks.enabled, display_name: 'Team Login' } };
      if (path.endsWith('/exchange')) return { access_token: 'a', refresh_token: 'r', user: { id: 'sso-user' } };
    });
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ['dialog.auth-dialog[open]', './authView.css'],
    ['dialog.safe-offline-dialog[open]', '../settings/components/safe-offline-modal.css'],
  ])('centers %s independently of the global margin reset', (selector, cssPath) => {
    const declarations: Record<string, string> = {};
    postcss.parse(readFileSync(new URL(cssPath, import.meta.url), 'utf8')).walkRules(selector, (rule) => {
      rule.walkDecls(({ prop, value }) => { declarations[prop] = value; });
    });
    expect(declarations).toMatchObject({
      position: 'fixed', top: '50%', left: '50%', right: 'auto', bottom: 'auto',
      transform: 'translate(-50%, -50%)', margin: '0',
    });
  });

  it('discovers Folven ID SMS, keeps login free of invite CTA, and exposes invite signup', async () => {
    mocks.native = true;
    const invoke = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    mocks.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/auth/config') return { allow_signup: false, version: '0.1.26' };
      if (path === '/api/id/config') return {
        brand_name: '织野账号 · Folven ID', signup_mode: 'invite', captcha_enabled: true,
        captcha_prefix: 'example-prefix', captcha_scene_id: 'example-scene',
        terms_version: '2026-01', privacy_version: '2026-01',
      };
      if (path === '/api/id/invites/validate') return { valid: true };
      if (path === '/api/id/sms/send-code') return { ok: true };
      if (path === '/api/id/register') return { access_token: 'a', refresh_token: 'r', user: { id: 'reg-user' } };
      throw new ApiError(404, undefined);
    });
    const initCaptcha = vi.fn((options: { getInstance?: (instance: object) => void; captchaVerifyCallback?: (token: string) => Promise<unknown> }) => {
      options.getInstance?.({});
      return Promise.resolve();
    });
    vi.stubGlobal('initAliyunCaptcha', initCaptcha);
    await act(async () => root.render(<AuthView />));
    const authOptions = mocks.request.mock.calls[0]?.[1];
    expect(mocks.request).toHaveBeenCalledWith('/api/id/config', {
      auth: false, allowLocal: true, cache: 'no-store', signal: authOptions.signal,
    });
    expect(container.querySelector('[autocomplete=current-password]')).toBeNull();
    const submit = container.querySelector('button[type=submit]');
    expect(submit?.textContent).toBe('登录');
    // Login view must NOT ask for an invite code or show the apply-for-invite CTA.
    expect(container.querySelector('input[name=invite_code]')).toBeNull();
    expect(container.querySelector('a[href="https://id.jzhou.zj.cn/register"]')).toBeNull();
    const phone = container.querySelector<HTMLInputElement>('input[type=tel]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setValue.call(phone, '+8613800000000'); phone.dispatchEvent(new Event('input', { bubbles: true })); });
    const send = [...container.querySelectorAll('button')].find((button) => button.textContent === '获取验证码');
    for (const primary of [submit, send]) {
      expect(Array.from(primary?.classList ?? [])).toEqual(expect.arrayContaining([
        'bg-[color:var(--fv-accent-fill)]', 'text-[color:var(--fv-accent-text-on)]',
        'hover:bg-[color:var(--fv-accent-fill-hover)]',
      ]));
    }
    const trigger = container.querySelector<HTMLButtonElement>('#aliyun-captcha-trigger')!;
    const triggerClick = vi.spyOn(trigger, 'click');
    await act(async () => send?.click());
    expect(initCaptcha).toHaveBeenCalledWith(expect.objectContaining({
      prefix: 'example-prefix', SceneId: 'example-scene', region: 'cn', immediate: true,
    }));
    expect(triggerClick).toHaveBeenCalledOnce();
    // Switch to SMS signup view: invite code + external apply link + terms consent appear.
    const toSignup = [...container.querySelectorAll('button')].find((button) => button.textContent === '注册新账号');
    expect(toSignup).toBeTruthy();
    await act(async () => toSignup?.click());
    expect(container.querySelector('button[type=submit]')?.textContent).toBe('注册');
    const inviteInput = container.querySelector<HTMLInputElement>('input[name=invite_code]')!;
    expect(inviteInput).toBeTruthy();
    const invite = container.querySelector<HTMLAnchorElement>('a[href="https://id.jzhou.zj.cn/register"]');
    expect(invite?.textContent).toBe('没有邀请码？前往申请 ↗');
    expect(invite?.getAttribute('target')).toBe('_blank');
    await act(async () => invite?.click());
    expect(invoke).toHaveBeenCalledWith('open_external_action_url', {
      url: 'https://id.jzhou.zj.cn/register', serverBaseUrl: 'https://id.jzhou.zj.cn',
    });
    // Complete registration request against /api/id/register (not /api/v1/auth/api/id/register).
    await act(async () => {
      setValue.call(inviteInput, 'DAILY-TEST-0001');
      inviteInput.dispatchEvent(new Event('input', { bubbles: true }));
      const codeInput = container.querySelector<HTMLInputElement>('input[autocomplete=one-time-code]')!;
      setValue.call(codeInput, '123456');
      codeInput.dispatchEvent(new Event('input', { bubbles: true }));
      container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    });
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(mocks.request).toHaveBeenCalledWith('/api/id/invites/validate', expect.objectContaining({ json: { code: 'DAILY-TEST-0001' } }));
    expect(mocks.request).toHaveBeenCalledWith('/api/id/register', expect.objectContaining({
      method: 'POST',
      json: expect.objectContaining({
        phone: '+8613800000000', sms_code: '123456', invite_code: 'DAILY-TEST-0001',
        terms_accepted: true, terms_version: '2026-01', privacy_version: '2026-01',
      }),
    }));
    expect(mocks.setTokens).toHaveBeenCalledWith({ accessToken: 'a', refreshToken: 'r', userId: 'reg-user' });
  });

  describe('Aliyun CAPTCHA', () => {
    interface CaptchaOptions {
      getInstance: (instance: object) => void;
      captchaVerifyCallback: (token: string) => Promise<CaptchaOutcome>;
      onClose: () => void;
      slideStyle: { width: number; height: number };
    }

    async function renderSmsCaptcha(sendSms: () => Promise<unknown> = async () => ({ ok: true })) {
      useI18nStore.getState().setLanguage('en-US');
      mocks.request.mockImplementation(async (path: string) => {
        if (path === '/api/v1/auth/config') return { auth_mode: 'sms', provider: 'aliyun' };
        if (path === '/api/v1/auth/captcha/config') return { enabled: true, prefix: 'example-prefix', scene_id: 'example-scene' };
        if (path === '/api/v1/auth/sms/send') return sendSms();
        throw new ApiError(404, undefined);
      });
      const initCaptcha = vi.fn(async ({ getInstance }: CaptchaOptions) => { getInstance({}); });
      vi.stubGlobal('initAliyunCaptcha', initCaptcha);
      await act(async () => root.render(<AuthView />));
      const phone = container.querySelector<HTMLInputElement>('input[type=tel]')!;
      const send = [...container.querySelectorAll('button')].find((button) => button.textContent === enUS['auth.getCode'])!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(phone, '+8613800000000');
        phone.dispatchEvent(new Event('input', { bubbles: true }));
      });
      return {
        initCaptcha,
        closeCaptcha: () => initCaptcha.mock.calls[0]![0].onClose(),
        slideStyle: () => initCaptcha.mock.calls[0]![0].slideStyle,
        openCaptcha: async () => {
          await act(async () => send.click());
          return initCaptcha.mock.calls[0]![0].captchaVerifyCallback;
        },
      };
    }

    it.each([
      ['CAPTCHA_REQUIRED', 400, { code: 'CAPTCHA_REQUIRED' }, false, 'auth.captchaRequired'],
      ['CAPTCHA_UNAVAILABLE', 502, { code: 'CAPTCHA_UNAVAILABLE' }, true, 'auth.captchaUnavailable'],
      ['legacy required message', 400, '请先完成人机验证', false, 'auth.captchaRequired'],
      ['legacy failed message', 400, '人机验证未通过，请重试', false, 'auth.captchaFailed'],
      ['legacy unavailable message', 502, '人机验证服务暂时不可用，请稍后重试', true, 'auth.captchaUnavailable'],
      ['CAPTCHA verification failed', 400, 'CAPTCHA verification failed', false, 'auth.captchaFailed'],
      ['CAPTCHA provider unavailable', 502, 'CAPTCHA provider unavailable', true, 'auth.captchaUnavailable'],
      ['HTTP 429', 429, undefined, true, 'error.rateLimit'],
    ] satisfies [string, number, unknown, boolean, MessageKey][])('localizes %s and reports the corresponding CAPTCHA result', async (_name, status, detail, captchaResult, message) => {
      const { openCaptcha } = await renderSmsCaptcha(async () => { throw new ApiError(status, { detail }); });
      const verify = await openCaptcha();
      await act(async () => {
        expect(await verify('captcha-token')).toEqual({ captchaResult, bizResult: false });
      });
      if (message === 'auth.captchaFailed') expect(container.querySelector('[role=alert]')).toBeNull();
      else expect(container.querySelector('[role=alert]')?.textContent).toBe(enUS[message]);
    });

    it('silences first-round 403 CAPTCHA_FAILED and reports the SDK result', async () => {
      const { openCaptcha } = await renderSmsCaptcha(async () => { throw new ApiError(403, { detail: { code: 'CAPTCHA_FAILED' } }); });
      const verify = await openCaptcha();
      await act(async () => {
        expect(await verify('captcha-token')).toEqual({ captchaResult: false, bizResult: false });
      });
      expect(container.querySelector('[role=alert]')).toBeNull();
    });

    it('shows second-round 403 CAPTCHA_FAILED after a silent first failure', async () => {
      const { openCaptcha } = await renderSmsCaptcha(async () => { throw new ApiError(403, { detail: { code: 'CAPTCHA_FAILED' } }); });
      const verify = await openCaptcha();
      await act(async () => {
        expect(await verify('first-token')).toEqual({ captchaResult: false, bizResult: false });
        expect(await verify('second-token')).toEqual({ captchaResult: false, bizResult: false });
      });
      expect(container.querySelector('[role=alert]')?.textContent).toBe(enUS['auth.captchaFailed']);
    });

    it('reports a pending first-round CAPTCHA_FAILED only when the popup closes', async () => {
      const { openCaptcha, closeCaptcha } = await renderSmsCaptcha(async () => { throw new ApiError(403, { detail: { code: 'CAPTCHA_FAILED' } }); });
      const verify = await openCaptcha();
      await act(async () => { await verify('captcha-token'); });
      expect(container.querySelector('[role=alert]')).toBeNull();
      await act(async () => closeCaptcha());
      expect(container.querySelector('[role=alert]')?.textContent).toBe(enUS['auth.captchaFailed']);
    });

    it('does not report popup close without a pending first-round CAPTCHA_FAILED', async () => {
      const { openCaptcha, closeCaptcha } = await renderSmsCaptcha();
      await openCaptcha();
      await act(async () => closeCaptcha());
      expect(container.querySelector('[role=alert]')).toBeNull();
    });

    it('immediately reports non-CAPTCHA_FAILED errors on the first round', async () => {
      const { openCaptcha } = await renderSmsCaptcha(async () => { throw new ApiError(502, { detail: { code: 'CAPTCHA_UNAVAILABLE' } }); });
      const verify = await openCaptcha();
      await act(async () => {
        expect(await verify('captcha-token')).toEqual({ captchaResult: true, bizResult: false });
      });
      expect(container.querySelector('[role=alert]')?.textContent).toBe(enUS['auth.captchaUnavailable']);
    });

    it.each([[100, 220], [320, 272], [500, 320]])('clamps the SDK slider width at viewport %i', async (innerWidth, expected) => {
      vi.stubGlobal('innerWidth', innerWidth);
      const { slideStyle, openCaptcha } = await renderSmsCaptcha();
      await openCaptcha();
      expect(slideStyle().width).toBe(expected);
    });

    it('reports CAPTCHA and business success after the SMS request succeeds', async () => {
      const { openCaptcha } = await renderSmsCaptcha();
      const verify = await openCaptcha();
      await act(async () => {
        expect(await verify('captcha-token')).toEqual({ captchaResult: true, bizResult: true });
      });
      expect(container.querySelector('[role=status]')?.textContent).toBe(enUS['auth.smsSent']);
    });

    it('skips the trigger click when the SDK already opened the popup', async () => {
      const { initCaptcha, openCaptcha } = await renderSmsCaptcha();
      const trigger = container.querySelector<HTMLButtonElement>('#aliyun-captcha-trigger')!;
      const triggerClick = vi.spyOn(trigger, 'click');
      const popup = document.createElement('div');
      popup.id = 'aliyunCaptcha-window-popup';
      popup.style.display = 'block';
      popup.style.visibility = 'visible';
      initCaptcha.mockImplementationOnce(async ({ getInstance }) => {
        getInstance({});
        await Promise.resolve();
        document.body.append(popup);
      });

      await openCaptcha();

      expect(popup.isConnected).toBe(true);
      expect(triggerClick).not.toHaveBeenCalled();
    });

    it('rejects a second verification while the first SMS request is pending', async () => {
      let finishSend!: () => void;
      const pendingSend = new Promise<void>((resolve) => { finishSend = resolve; });
      const sendSms = vi.fn().mockReturnValueOnce(pendingSend).mockResolvedValue({ ok: true });
      const { openCaptcha } = await renderSmsCaptcha(sendSms);
      const verify = await openCaptcha();

      await act(async () => {
        const first = verify('first-token');
        const duplicate = await verify('duplicate-token');
        finishSend();
        expect(await first).toEqual({ captchaResult: true, bizResult: true });
        expect(duplicate).toEqual({ captchaResult: false, bizResult: false });
      });
      expect(sendSms).toHaveBeenCalledOnce();
    });
  });

  it.each([undefined, 'legacy'])('uses password login when Folven ID is absent (mode %s)', async (mode) => {
    mocks.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/auth/config') return { auth_mode: mode, allow_signup: true };
      throw new ApiError(404, undefined);
    });
    await act(async () => root.render(<AuthView />));
    expect(mocks.request.mock.calls.some(([path]) => path === '/api/id/config')).toBe(true);
    expect(container.querySelector('[autocomplete=current-password]')).toBeTruthy();
    expect(container.querySelector('input[type=tel]')).toBeNull();
    expect(container.querySelector('[role=alert]')).toBeNull();
  });

  it.each([null, [], 'not JSON', new SyntaxError('Malformed JSON')])('rejects invalid server config %j', async (value) => {
    mocks.request.mockImplementation(async () => {
      if (value instanceof SyntaxError) throw value;
      return value;
    });
    await act(async () => root.render(<AuthView />));
    expect(container.querySelector('[role=alert]')?.textContent).toBe('无法连接到行板服务器。');
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(container.querySelector('button[type=submit]')).toBeNull();
  });

  it('shows local-merge reassurance and Retry/Continue offline recovery when /auth/config fails', async () => {
    useI18nStore.getState().setLanguage('en-US');
    const onClose = vi.fn();
    let fail = true;
    mocks.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/auth/config') {
        if (fail) throw new SyntaxError('Unexpected token <');
        return { auth_mode: 'password', allow_signup: true, provider: 'none', site_key: '' };
      }
      if (path.endsWith('/providers')) return { oidc: { enabled: false, display_name: '' } };
      return undefined;
    });

    await act(async () => root.render(<AuthView fromLocalOnly onClose={onClose} />));
    expect(container.textContent).toContain('Signing in creates a local safety backup and merges your existing local tasks into your account.');
    expect(container.querySelector('[role=alert]')?.textContent).toBe('Could not connect to the Folven Day server.');
    expect(container.querySelector('button[type=submit]')).toBeNull();

    const buttons = [...container.querySelectorAll('button')];
    const retryBtn = buttons.find((item) => item.textContent?.trim() === 'Retry connection');
    const offlineBtn = buttons.find((item) => item.textContent?.trim() === 'Continue offline');
    expect(retryBtn).toBeTruthy();
    expect(offlineBtn).toBeTruthy();

    await act(async () => offlineBtn?.click());
    expect(onClose).toHaveBeenCalledOnce();

    fail = false;
    await act(async () => retryBtn?.click());
    expect(container.querySelector('[autocomplete=current-password]')).toBeTruthy();
    expect(container.querySelector('button[type=submit]')?.textContent?.trim()).toBe('Sign in');
  });

  it.each(['password', 'sms'])('preserves explicit %s config without probing Folven ID', async (auth_mode) => {
    mocks.request.mockResolvedValue({ auth_mode, allow_signup: false, provider: 'none', site_key: '' });
    await act(async () => root.render(<AuthView />));
    expect(mocks.request.mock.calls.some(([path]) => path === '/api/id/config')).toBe(false);
    expect(container.querySelector(auth_mode === 'sms' ? 'input[type=tel]' : '[autocomplete=current-password]')).toBeTruthy();
  });

  it('ignores an aborted Folven ID probe without displaying a password fallback or error', async () => {
    mocks.request.mockImplementation(async (path: string) => {
      if (path === '/api/id/config') throw new DOMException('aborted', 'AbortError');
      return { allow_signup: false };
    });
    await act(async () => root.render(<AuthView />));
    expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['/api/v1/auth/config', '/api/id/config']);
    expect(container.querySelector('[role=alert]')).toBeNull();
  });

  it('discovers providers and adds no sign-in control when OIDC is disabled', async () => {
    await act(async () => root.render(<AuthView />));
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/providers', expect.objectContaining({ auth: false }));
    expect(container.querySelector('a[href*="oidc/login"]')).toBeNull();
    expect(container.textContent).not.toContain('Team Login');
  });

  it('uses same-origin auth config on the web without rendering a server URL field', async () => {
    await act(async () => root.render(<AuthView />));
    expect(mocks.setBaseUrl).toHaveBeenCalledExactlyOnceWith('');
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/config', expect.objectContaining({ auth: false, allowLocal: true }));
    expect(container.querySelector('input[autocomplete=url]')).toBeNull();
  });

  it('loads the same-origin sign-in form immediately when the account modal opens on web', async () => {
    const close = vi.fn();
    await act(async () => root.render(<AuthView onClose={close} serverUrl="https://day.example.com" />));
    const dialog = container.querySelector('dialog');
    expect(dialog?.open).toBe(true);
    expect(Array.from(dialog?.querySelector('button.auth-icon-button')?.classList ?? [])).toEqual(expect.arrayContaining([
      'rounded-[var(--fv-r-sm)]', 'text-[color:var(--fv-ink-secondary)]',
      'hover:bg-[color:var(--fv-bg-subtle)]', 'hover:text-[color:var(--fv-ink-primary)]',
    ]));
    expect(dialog?.querySelector('h1')?.textContent).toBe('织野账号 · Folven ID');
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/config', expect.objectContaining({ auth: false, allowLocal: true }));
    expect(dialog?.querySelector('input[autocomplete=url]')).toBeNull();
    expect(dialog?.querySelector('[autocomplete="username"]')).toBeTruthy();
    expect(mocks.setBaseUrl).toHaveBeenCalledExactlyOnceWith('');

    await act(async () => dialog?.dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(close).toHaveBeenCalledOnce();
  });

  it('reveals the self-hosted URL field only after selection on native sign-in', async () => {
    mocks.native = true;
    await act(async () => root.render(<AuthView />));
    expect(container.querySelector('input[autocomplete=url]')).toBeNull();
    const toggle = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('自托管'));
    expect(toggle).toBeTruthy();
    await act(async () => toggle?.click());
    expect(container.querySelector('input[autocomplete=url]')).toBeTruthy();
  });

  it('prefills and probes a native self-hosted server supplied explicitly by settings', async () => {
    mocks.native = true;
    const serverUrl = 'https://day.example.com';
    await act(async () => root.render(<AuthView onClose={vi.fn()} serverUrl={serverUrl} />));
    expect(container.querySelector<HTMLInputElement>('input[autocomplete=url]')?.value).toBe(serverUrl);
    expect(mocks.setBaseUrl).toHaveBeenCalledExactlyOnceWith(serverUrl);
    expect(container.querySelector('[autocomplete="username"]')).toBeTruthy();
  });

  it('shows the configured provider and forwards the invite entered in the signup form', async () => {
    mocks.enabled = true;
    await act(async () => root.render(<AuthView />));
    const link = container.querySelector('a');
    expect(link?.textContent).toBe('使用 Team Login 登录');
    expect(link?.getAttribute('href')).toBe(`${window.location.origin}/api/v1/auth/oidc/login`);

    const register = [...container.querySelectorAll('button')].find((button) => button.textContent === '注册新账号');
    await act(async () => register?.click());
    const invite = container.querySelector<HTMLInputElement>('input[name=invite_code]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(invite, ' TEAM+INVITE ');
      invite.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(link?.getAttribute('href')).toBe(`${window.location.origin}/api/v1/auth/oidc/login?invite=TEAM%2BINVITE`);
  });

  it('exchanges the callback code once under Strict Mode using device metadata', async () => {
    window.history.replaceState({ keep: true }, '', '/?oidc_code=code&view=day#today');
    await act(async () => root.render(<StrictMode><AuthViewWithCallback /></StrictMode>));
    const exchanges = mocks.request.mock.calls.filter(([path]) => path === '/api/v1/auth/oidc/exchange');
    expect(exchanges).toHaveLength(1);
    expect(exchanges[0]?.[1]).toMatchObject({ method: 'POST', auth: false, credentials: 'same-origin', json: {
      code: 'code', platform: 'web', device_name: expect.stringMatching(/^DailyOS Web/), client_id: localStorage.getItem('dailyos.client_id'),
    } });
    expect(mocks.setTokens).toHaveBeenCalledOnce();
    expect(mocks.setTokens).toHaveBeenCalledWith({ accessToken: 'a', refreshToken: 'r', userId: 'sso-user' });
    expect(window.location.search).toBe('?view=day');
    expect(window.location.hash).toBe('#today');
    expect(window.history.state).toEqual({ keep: true });
  });

  it('localizes callback errors and removes them from the URL', async () => {
    window.history.replaceState(null, '', '/?oidc_error=invite_required');
    await act(async () => root.render(<AuthViewWithCallback />));
    expect(container.querySelector('[role=alert]')?.textContent).toBe('使用单点登录创建账号时需要邀请码。');
    expect(window.location.search).toBe('');
    await act(async () => useI18nStore.getState().setLanguage('en-US'));
    expect(container.querySelector('[role=alert]')?.textContent).toBe('You need an invite code to create an account with single sign-on.');
    expect(mocks.setTokens).not.toHaveBeenCalled();
  });

  it('uses up-event backdrop dismissal with pointer cancellation in modal mode', async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<AuthView onClose={onClose} />));

    const backdrop = container.querySelector<HTMLElement>('.auth-backdrop');
    const dialog = container.querySelector<HTMLElement>('dialog.auth-dialog');
    expect(backdrop).toBeTruthy();
    expect(dialog).toBeTruthy();
    if (!backdrop || !dialog) return;

    // Down-event only must not dismiss
    await act(async () => {
      fireEvent.mouseDown(backdrop);
      fireEvent.pointerDown(backdrop);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Pointer cancel aborts dismissal
    await act(async () => {
      fireEvent.pointerCancel(backdrop);
      fireEvent.click(backdrop);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Dragging from backdrop into dialog aborts dismissal
    await act(async () => {
      fireEvent.pointerDown(backdrop);
      fireEvent.click(dialog);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Full pointerDown + click on backdrop dismisses once
    await act(async () => {
      fireEvent.pointerDown(backdrop);
      fireEvent.click(backdrop);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders localized AGPL-3.0 and Source Code footer links in standalone and modal views and opens them safely', async () => {
    await act(async () => root.render(<AuthView />));
    const links = [...container.querySelectorAll('footer a')];
    expect(links.map((link) => link.textContent)).toEqual(['GNU AGPL-3.0', '源代码']);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://github.com/jzhoucdt/folven-day/blob/main/LICENSE',
      'https://github.com/jzhoucdt/folven-day',
    ]);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.hasAttribute('onclick')).toBe(false);
    }

    await act(async () => useI18nStore.getState().setLanguage('en-US'));
    expect(links.map((link) => link.textContent)).toEqual(['GNU AGPL-3.0', 'Source Code']);

    const invoke = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    await act(async () => root.render(<AuthView onClose={vi.fn()} />));
    const modalFooterLinks = [...container.querySelectorAll<HTMLAnchorElement>('dialog footer a')];
    expect(modalFooterLinks.map((link) => link.textContent)).toEqual(['GNU AGPL-3.0', 'Source Code']);
    await act(async () => { for (const link of modalFooterLinks) link.click(); });
    expect(invoke).toHaveBeenCalledWith('open_external_action_url', {
      url: 'https://github.com/jzhoucdt/folven-day/blob/main/LICENSE', serverBaseUrl: undefined,
    });
    expect(invoke).toHaveBeenCalledWith('open_external_action_url', {
      url: 'https://github.com/jzhoucdt/folven-day', serverBaseUrl: undefined,
    });
  });
});
