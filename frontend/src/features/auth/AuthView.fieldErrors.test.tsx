// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { enUS } from '../../i18n/en-US';
import { ApiError } from '../../lib/apiClient';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  setBaseUrl: vi.fn(),
  setTokens: vi.fn(),
  native: false,
}));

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

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('AuthView field-level error identification', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('en-US');
    window.history.replaceState(null, '', '/');
    mocks.request.mockReset();
    mocks.setBaseUrl.mockReset();
    mocks.setTokens.mockReset();
    mocks.native = false;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('links setup password mismatch to confirmPassword, focuses it, and clears on edit', async () => {
    mocks.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/config')) {
        return { auth_mode: 'password', allow_signup: true, needs_setup: true, provider: 'none', site_key: '' };
      }
      return {};
    });

    await act(async () => root.render(<AuthView />));
    const username = container.querySelector<HTMLInputElement>('input[name="username"]');
    const password = container.querySelector<HTMLInputElement>('input[name="password"]');
    const confirm = container.querySelector<HTMLInputElement>('input[name="confirm_password"]');
    expect(username && password && confirm).toBeTruthy();

    await act(async () => {
      if (username) setInputValue(username, 'admin');
      if (password) setInputValue(password, 'correct-horse');
      if (confirm) setInputValue(confirm, 'wrong-horse');
    });
    await act(async () => {
      container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(confirm?.getAttribute('aria-invalid')).toBe('true');
    const errorId = confirm?.getAttribute('aria-describedby');
    expect(errorId).toBeTruthy();
    const errorEl = errorId ? document.getElementById(errorId) : null;
    expect(errorEl?.textContent).toBe(enUS['auth.passwordMismatch']);
    expect(errorEl?.getAttribute('role')).toBe('alert');
    expect(document.activeElement).toBe(confirm);

    await act(async () => {
      if (confirm) setInputValue(confirm, 'correct-horse');
    });
    expect(confirm?.getAttribute('aria-invalid')).toBeNull();
    expect(confirm?.getAttribute('aria-describedby')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('links SMS phone/code errors to their inputs and keeps Get code aligned on the input row', async () => {
    mocks.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/config')) {
        return { auth_mode: 'sms', allow_signup: false, provider: 'none', site_key: '' };
      }
      if (path.endsWith('/verify-code')) {
        throw new ApiError(400, { detail: 'Invalid verification code' });
      }
      return {};
    });

    await act(async () => root.render(<AuthView />));
    const phone = container.querySelector<HTMLInputElement>('input[type="tel"]');
    const code = container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]');
    const getCodeBtn = [...container.querySelectorAll('button')].find((btn) => btn.textContent === enUS['auth.getCode']);
    expect(phone && code && getCodeBtn).toBeTruthy();

    // Invalid phone when clicking Get code
    await act(async () => getCodeBtn?.click());
    expect(phone?.getAttribute('aria-invalid')).toBe('true');
    const phoneErrId = phone?.getAttribute('aria-describedby');
    expect(phoneErrId && document.getElementById(phoneErrId)?.textContent).toBe(enUS['auth.invalidPhone']);
    expect(document.activeElement).toBe(phone);

    // Fix phone -> clears phone error
    await act(async () => {
      if (phone) setInputValue(phone, '+8613800000000');
      if (code) setInputValue(code, '123456');
    });
    expect(phone?.getAttribute('aria-invalid')).toBeNull();

    // Submit invalid verification code -> error linked to code input, outside the input+button row
    await act(async () => {
      container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(code?.getAttribute('aria-invalid')).toBe('true');
    const codeErrId = code?.getAttribute('aria-describedby');
    const codeErrEl = codeErrId ? document.getElementById(codeErrId) : null;
    expect(codeErrEl?.textContent).toBe(enUS['auth.invalidCode']);
    expect(document.activeElement).toBe(code);

    // Verify Get code button and code input share the same items-start row, and error is a sibling below that row
    const row = code?.parentElement;
    expect(row?.contains(getCodeBtn ?? null)).toBe(true);
    expect(row?.className).toContain('items-start');
    expect(row?.contains(codeErrEl)).toBe(false);
    expect(row?.nextElementSibling).toBe(codeErrEl);
  });

  it('keeps non-field errors like HTTP 429 in the form-level alert without marking inputs invalid', async () => {
    mocks.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/config')) {
        return { auth_mode: 'password', allow_signup: false, provider: 'none', site_key: '' };
      }
      if (path.endsWith('/login')) {
        throw new ApiError(429, { detail: 'Too many requests' });
      }
      return {};
    });

    await act(async () => root.render(<AuthView />));
    const identifier = container.querySelector<HTMLInputElement>('input[autocomplete="username"]');
    const password = container.querySelector<HTMLInputElement>('input[autocomplete="current-password"]');
    await act(async () => {
      if (identifier) setInputValue(identifier, 'alice');
      if (password) setInputValue(password, 'secret1234');
    });
    await act(async () => {
      container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(identifier?.getAttribute('aria-invalid')).toBeNull();
    expect(password?.getAttribute('aria-invalid')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(enUS['error.rateLimit']);
  });

  it('links native self-hosted server URL errors to the server input and clears on edit', async () => {
    mocks.native = true;
    mocks.setBaseUrl.mockImplementation((value: string) => {
      if (value === 'bad-url') throw new Error('invalid');
    });
    mocks.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/config')) {
        return { auth_mode: 'password', allow_signup: false, provider: 'none', site_key: '' };
      }
      return {};
    });

    await act(async () => root.render(<AuthView />));
    const toggle = [...container.querySelectorAll('button')].find((btn) => btn.textContent === enUS['auth.useSelfHosted']);
    await act(async () => toggle?.click());

    const serverInput = container.querySelector<HTMLInputElement>('input[autocomplete="url"]');
    expect(serverInput).toBeTruthy();
    await act(async () => {
      if (serverInput) setInputValue(serverInput, 'bad-url');
    });
    await act(async () => {
      container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(serverInput?.getAttribute('aria-invalid')).toBe('true');
    const errorId = serverInput?.getAttribute('aria-describedby');
    expect(errorId && document.getElementById(errorId)?.textContent).toBe(enUS['auth.invalidServer']);
    expect(document.activeElement).toBe(serverInput);

    await act(async () => {
      if (serverInput) setInputValue(serverInput, 'https://day.example.com');
    });
    expect(serverInput?.getAttribute('aria-invalid')).toBeNull();
  });
});
