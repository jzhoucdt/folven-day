import { useSyncExternalStore } from 'react';
import { isAndroidCapacitor } from '../native/androidBridge';

export type PerfTier = 'lite' | 'standard';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const PERF_TIER_ATTR = 'data-perf-tier';

interface NavigatorWithDeviceMemory extends Navigator {
  deviceMemory?: unknown;
}

function getReducedMotionMediaQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY);
  } catch {
    return null;
  }
}

/**
 * Computes the adaptive performance tier from hardware hints, Android WebView runtime,
 * and OS reduced-motion preference. Missing navigator properties (e.g. deviceMemory on
 * Safari/Firefox) are treated as unknown rather than throwing or forcing `lite`.
 */
export function detectPerfTier(): PerfTier {
  if (isAndroidCapacitor()) {
    return 'lite';
  }

  if (typeof navigator !== 'undefined') {
    try {
      const deviceMemory = (navigator as NavigatorWithDeviceMemory).deviceMemory;
      if (typeof deviceMemory === 'number' && Number.isFinite(deviceMemory) && deviceMemory <= 4) {
        return 'lite';
      }
    } catch {
      // Treat inaccessible deviceMemory as unknown.
    }

    try {
      const hardwareConcurrency = navigator.hardwareConcurrency;
      if (typeof hardwareConcurrency === 'number' && Number.isFinite(hardwareConcurrency) && hardwareConcurrency <= 4) {
        return 'lite';
      }
    } catch {
      // Treat inaccessible hardwareConcurrency as unknown.
    }
  }

  const reducedMotion = getReducedMotionMediaQuery();
  if (reducedMotion?.matches === true) {
    return 'lite';
  }

  return 'standard';
}

export function applyPerfTier(tier: PerfTier): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute(PERF_TIER_ATTR, tier);
  }
}

let cachedTier: PerfTier | null = null;
const listeners = new Set<() => void>();
let activeMediaCleanup: (() => void) | null = null;

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

function syncPerfTier(): PerfTier {
  const next = detectPerfTier();
  const changed = cachedTier !== next;
  cachedTier = next;
  applyPerfTier(next);
  if (changed) {
    notifyListeners();
  }
  return next;
}

function attachMediaListener(): () => void {
  const media = getReducedMotionMediaQuery();
  if (!media) {
    return () => {};
  }

  const onChange = () => {
    syncPerfTier();
  };

  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }

  // Legacy WebView / Safari fallback
  if (typeof media.addListener === 'function') {
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }

  return () => {};
}

/**
 * Computes and applies `data-perf-tier` on `document.documentElement` immediately and
 * subscribes to `prefers-reduced-motion` media query changes.
 */
export function initializePerfTier(): () => void {
  activeMediaCleanup?.();
  syncPerfTier();
  const cleanup = attachMediaListener();
  activeMediaCleanup = cleanup;

  return () => {
    if (activeMediaCleanup === cleanup) {
      activeMediaCleanup = null;
    }
    cleanup();
  };
}

export function getPerfTier(): PerfTier {
  if (cachedTier === null) {
    cachedTier = detectPerfTier();
    applyPerfTier(cachedTier);
  }
  return cachedTier;
}

export function subscribePerfTier(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePerfTier(): PerfTier {
  return useSyncExternalStore(subscribePerfTier, getPerfTier, () => 'standard');
}

/** Resets cached tier state and detaches active listeners (intended for unit tests). */
export function resetPerfTierForTest(): void {
  activeMediaCleanup?.();
  activeMediaCleanup = null;
  cachedTier = null;
  listeners.clear();
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.removeAttribute(PERF_TIER_ATTR);
  }
}
