import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectPerfTier,
  getPerfTier,
  initializePerfTier,
  resetPerfTierForTest,
  usePerfTier,
} from './perfTier';

type MediaListener = (event: MediaQueryListEvent) => void;

function createMockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<MediaListener>();
  const addEventListener = vi.fn((type: string, listener: MediaListener) => {
    if (type === 'change') listeners.add(listener);
  });
  const removeEventListener = vi.fn((type: string, listener: MediaListener) => {
    if (type === 'change') listeners.delete(listener);
  });

  const mediaQuery = {
    media: '(prefers-reduced-motion: reduce)',
    get matches() {
      return matches;
    },
    addEventListener,
    removeEventListener,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };

  vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery));

  return {
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: mediaQuery.media } as MediaQueryListEvent;
      listeners.forEach((listener) => listener(event));
    },
    addEventListener,
    removeEventListener,
  };
}

function setNavigatorHardware(options: { deviceMemory?: unknown; hardwareConcurrency?: unknown }) {
  if ('deviceMemory' in options) {
    Object.defineProperty(navigator, 'deviceMemory', {
      configurable: true,
      value: options.deviceMemory,
    });
  } else {
    delete (navigator as Navigator & { deviceMemory?: unknown }).deviceMemory;
  }

  if ('hardwareConcurrency' in options) {
    Object.defineProperty(navigator, 'hardwareConcurrency', {
      configurable: true,
      value: options.hardwareConcurrency,
    });
  }
}

describe('perfTier', () => {
  const originalHardwareConcurrency = Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency')
    ?? Object.getOwnPropertyDescriptor(navigator, 'hardwareConcurrency');
  const originalDeviceMemory = Object.getOwnPropertyDescriptor(navigator, 'deviceMemory');

  beforeEach(() => {
    resetPerfTierForTest();
    delete (window as Window & { Capacitor?: unknown }).Capacitor;
    setNavigatorHardware({ deviceMemory: 8, hardwareConcurrency: 8 });
    createMockMatchMedia(false);
  });

  afterEach(() => {
    resetPerfTierForTest();
    vi.unstubAllGlobals();
    delete (window as Window & { Capacitor?: unknown }).Capacitor;
    if (originalDeviceMemory) {
      Object.defineProperty(navigator, 'deviceMemory', originalDeviceMemory);
    } else {
      delete (navigator as Navigator & { deviceMemory?: unknown }).deviceMemory;
    }
    if (originalHardwareConcurrency) {
      Object.defineProperty(navigator, 'hardwareConcurrency', originalHardwareConcurrency);
    }
  });

  it('selects standard tier on capable hardware with reduced motion off', () => {
    expect(detectPerfTier()).toBe('standard');
  });

  it('selects lite tier when navigator.deviceMemory <= 4', () => {
    setNavigatorHardware({ deviceMemory: 4, hardwareConcurrency: 8 });
    expect(detectPerfTier()).toBe('lite');

    setNavigatorHardware({ deviceMemory: 2, hardwareConcurrency: 8 });
    expect(detectPerfTier()).toBe('lite');
  });

  it('selects lite tier when navigator.hardwareConcurrency <= 4', () => {
    setNavigatorHardware({ deviceMemory: 8, hardwareConcurrency: 4 });
    expect(detectPerfTier()).toBe('lite');

    setNavigatorHardware({ deviceMemory: 8, hardwareConcurrency: 2 });
    expect(detectPerfTier()).toBe('lite');
  });

  it('selects lite tier when running in Android Capacitor WebView', () => {
    (window as Window & { Capacitor?: { getPlatform: () => string } }).Capacitor = {
      getPlatform: () => 'android',
    };
    expect(detectPerfTier()).toBe('lite');
  });

  it('selects lite tier when prefers-reduced-motion: reduce matches', () => {
    createMockMatchMedia(true);
    expect(detectPerfTier()).toBe('lite');
  });

  it('treats missing navigator.deviceMemory (Safari/Firefox) as unknown rather than throwing or forcing lite', () => {
    setNavigatorHardware({ hardwareConcurrency: 8 });
    expect('deviceMemory' in navigator).toBe(false);
    expect(() => detectPerfTier()).not.toThrow();
    expect(detectPerfTier()).toBe('standard');
  });

  it('treats undefined deviceMemory and hardwareConcurrency as unknown without throwing', () => {
    setNavigatorHardware({ deviceMemory: undefined, hardwareConcurrency: undefined });
    expect(() => detectPerfTier()).not.toThrow();
    expect(detectPerfTier()).toBe('standard');
  });

  it('applies data-perf-tier on document.documentElement and reacts to prefers-reduced-motion changes', () => {
    const media = createMockMatchMedia(false);
    const stop = initializePerfTier();

    expect(document.documentElement.getAttribute('data-perf-tier')).toBe('standard');
    expect(getPerfTier()).toBe('standard');

    const { result } = renderHook(() => usePerfTier());
    expect(result.current).toBe('standard');

    act(() => {
      media.setMatches(true);
    });
    expect(document.documentElement.getAttribute('data-perf-tier')).toBe('lite');
    expect(result.current).toBe('lite');

    act(() => {
      media.setMatches(false);
    });
    expect(document.documentElement.getAttribute('data-perf-tier')).toBe('standard');
    expect(result.current).toBe('standard');

    stop();
    expect(media.removeEventListener).toHaveBeenCalledTimes(1);
  });

  it('keeps data-perf-tier="lite" on low-memory devices even if prefers-reduced-motion turns off', () => {
    setNavigatorHardware({ deviceMemory: 4, hardwareConcurrency: 8 });
    const media = createMockMatchMedia(true);
    const stop = initializePerfTier();

    expect(document.documentElement.getAttribute('data-perf-tier')).toBe('lite');

    act(() => {
      media.setMatches(false);
    });
    expect(document.documentElement.getAttribute('data-perf-tier')).toBe('lite');

    stop();
  });
});
