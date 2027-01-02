import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerServiceWorkerWhenLoaded } from './serviceWorkerRegistration';

describe('registerServiceWorkerWhenLoaded', () => {
  const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  const originalReadyState = Object.getOwnPropertyDescriptor(document, 'readyState');

  afterEach(() => {
    if (originalServiceWorker) {
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    } else {
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
    if (originalReadyState) {
      Object.defineProperty(document, 'readyState', originalReadyState);
    } else {
      delete (document as { readyState?: unknown }).readyState;
    }
    vi.restoreAllMocks();
  });

  function mockServiceWorker() {
    const postMessage = vi.fn();
    const register = vi.fn().mockResolvedValue({});
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register,
        ready: Promise.resolve({ active: { postMessage } }),
      },
    });
    return { register, postMessage };
  }

  it('defers registration until window load when document is not yet complete', async () => {
    const { register, postMessage } = mockServiceWorker();
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'interactive' });

    registerServiceWorkerWhenLoaded({
      swUrl: '/sw.js',
      getLocale: () => 'en-US',
    });

    expect(register).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('load'));
    await vi.waitFor(() => {
      expect(register).toHaveBeenCalledWith('/sw.js');
      expect(postMessage).toHaveBeenCalledWith({ type: 'cache-locale', locale: 'en-US' });
    });
  });

  it('registers immediately when document is already complete', async () => {
    const { register, postMessage } = mockServiceWorker();
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });

    registerServiceWorkerWhenLoaded({
      swUrl: '/sw.js',
      getLocale: () => 'zh-CN',
    });

    await vi.waitFor(() => {
      expect(register).toHaveBeenCalledWith('/sw.js');
      expect(postMessage).toHaveBeenCalledWith({ type: 'cache-locale', locale: 'zh-CN' });
    });
  });
});
