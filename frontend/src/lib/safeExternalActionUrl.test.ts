import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRegistrableDomain, openExternalActionUrl, validateExternalActionUrl } from './safeExternalActionUrl';

describe('getRegistrableDomain', () => {
  it('handles multi-part public suffixes and invalid hosts', () => {
    expect(getRegistrableDomain('daily.example.zj.cn')).toBe('example.zj.cn');
    expect(getRegistrableDomain('zj.cn')).toBeNull();
    expect(getRegistrableDomain('localhost')).toBeNull();
    expect(getRegistrableDomain('127.0.0.1')).toBeNull();
    expect(getRegistrableDomain('bad..example.com')).toBeNull();
  });
});

describe('validateExternalActionUrl', () => {
  it('allows same-server roots and the Folven and repository action pages', () => {
    const base = 'https://daily.example.zj.cn';
    for (const url of [
      'https://billing.example.zj.cn/upgrade', 'https://example.zj.cn/billing',
      'https://folven.cn/pricing', 'https://pay.folven.cn/checkout',
      'https://github.com/jzhoucdt/folven-day', 'https://github.com/jzhoucdt/folven-day/releases/latest',
    ]) expect(validateExternalActionUrl(url, base)).toBe(new URL(url).href);
  });

  it('allows local HTTP only when the local server host matches', () => {
    expect(validateExternalActionUrl('http://localhost:8080/billing', 'http://localhost:3000')).toBe('http://localhost:8080/billing');
    expect(validateExternalActionUrl('http://127.0.0.1:3000/upgrade', 'http://127.0.0.1:8080')).toBe('http://127.0.0.1:3000/upgrade');
    expect(validateExternalActionUrl('http://localhost:8080/billing', 'http://127.0.0.1:3000')).toBeNull();
  });

  it('rejects other domains, unsafe protocols, credentials, and GitHub traversal', () => {
    const base = 'https://daily.example.zj.cn';
    for (const url of [
      'https://evil.zj.cn/upgrade', 'https://evil.com', 'https://notfolven.cn',
      'https://github.com/other/repo', 'https://github.com/jzhoucdt/folven-day/../other',
      'https://github.com/jzhoucdt/folven-day/%2e%2e/other', 'javascript:alert(1)',
      'data:text/html,hello', 'file:///etc/passwd', 'http://daily.example.zj.cn/upgrade',
      'https://user:pass@folven.cn/pay', 'https://folven.cn/a\\b',
    ]) expect(validateExternalActionUrl(url, base)).toBeNull();
  });
});

describe('openExternalActionUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('opens a validated URL on the web', async () => {
    const open = vi.spyOn(globalThis, 'open').mockReturnValue(null);
    expect(await openExternalActionUrl('https://folven.cn/pricing')).toBe(true);
    expect(open).toHaveBeenCalledWith('https://folven.cn/pricing', '_blank', 'noopener,noreferrer');
  });

  it('invokes the native opener in Tauri', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke };
    expect(await openExternalActionUrl('https://billing.example.zj.cn/upgrade', 'https://daily.example.zj.cn')).toBe(true);
    expect(invoke).toHaveBeenCalledWith('open_external_action_url', {
      url: 'https://billing.example.zj.cn/upgrade', serverBaseUrl: 'https://daily.example.zj.cn',
    });
  });
});
