// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function extractPreBootScript(): string {
  const html = readFileSync(resolve(frontendRoot, 'index.html'), 'utf8');
  const match = html.match(/<script>\s*([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error('Pre-boot inline script not found in frontend/index.html');
  return match[1];
}

afterEach(() => {
  cleanup();
  delete window.__DAILYOS_BOOT_SUCCEEDED__;
  delete window.__DAILYOS_SHOW_BOOT_ERROR__;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('pre-boot recovery and boot hook', () => {
  it('shows desktop reload advice instead of Android WebView copy on desktop browsers before boot', () => {
    document.body.innerHTML = '<div id="root"></div>';
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
    );
    window.eval(extractPreBootScript());

    window.__DAILYOS_SHOW_BOOT_ERROR__?.(new Error('Chunk load failed'));

    const text = document.getElementById('root')?.textContent ?? '';
    expect(text).toContain('Folven Day could not start');
    expect(text).toContain('Please reload the page or update your browser');
    expect(text).not.toContain('Android System WebView');
    expect(text).toContain('Chunk load failed');
  });

  it('shows Android System WebView advice on Android WebView before boot', () => {
    document.body.innerHTML = '<div id="root"></div>';
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/114.0.0.0 Mobile Safari/537.36',
    );
    window.eval(extractPreBootScript());

    window.__DAILYOS_SHOW_BOOT_ERROR__?.(new Error('SyntaxError: Unexpected token'));

    const text = document.getElementById('root')?.textContent ?? '';
    expect(text).toContain('Android System WebView');
    expect(text).toContain('SyntaxError: Unexpected token');
  });

  it('suppresses the pre-boot error card after window.__DAILYOS_BOOT_SUCCEEDED__ is called', () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.eval(extractPreBootScript());

    window.__DAILYOS_BOOT_SUCCEEDED__?.();
    window.__DAILYOS_SHOW_BOOT_ERROR__?.(new Error('Post-boot crash'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Post-boot window error' }));

    expect(document.getElementById('root')?.childNodes.length).toBe(0);
  });

  it('invokes window.__DAILYOS_BOOT_SUCCEEDED__ when main.tsx mounts', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const bootSucceeded = vi.fn();
    window.__DAILYOS_BOOT_SUCCEEDED__ = bootSucceeded;

    const renderMock = vi.fn();
    vi.doMock('react-dom/client', () => ({
      createRoot: () => ({ render: renderMock }),
    }));
    vi.doMock('./App', () => ({
      default: () => null,
    }));
    vi.doMock('./lib/apiClient', () => ({
      apiClient: {
        subscribeSession: () => () => undefined,
        subscribeRevocation: () => () => undefined,
        getUserId: () => undefined,
        resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
      },
    }));
    vi.doMock('./sessionLifecycle', () => ({
      ensureCacheOwner: async () => undefined,
    }));
    vi.doMock('./storage/syncEngine', () => ({
      syncEngine: {
        start: () => undefined,
        stop: () => undefined,
        syncNativeOutbox: async () => undefined,
      },
    }));

    const { ErrorBoundary } = await import('./components/ErrorBoundary');
    await import('./main');

    expect(renderMock).toHaveBeenCalledTimes(1);
    const renderedTree = renderMock.mock.calls[0]?.[0] as { props?: { children?: { type?: unknown; props?: { scope?: string } } } };
    expect(renderedTree?.props?.children?.type).toBe(ErrorBoundary);
    expect(renderedTree?.props?.children?.props?.scope).toBe('root');
    expect(bootSucceeded).toHaveBeenCalledTimes(1);
  });
});
