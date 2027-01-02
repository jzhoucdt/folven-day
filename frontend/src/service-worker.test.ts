// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

class MockCache {
  readonly entries = new Map<string, Response>();

  async match(request: Request | string): Promise<Response | undefined> {
    const url = typeof request === 'string' ? request : request.url;
    return this.entries.get(url)?.clone();
  }

  async put(request: Request | string, response: Response): Promise<void> {
    const url = typeof request === 'string' ? request : request.url;
    this.entries.set(url, response.clone());
  }

  async delete(request: Request | string): Promise<boolean> {
    const url = typeof request === 'string' ? request : request.url;
    return this.entries.delete(url);
  }

  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
}

class MockCacheStorage {
  readonly stores = new Map<string, MockCache>();

  async open(name: string): Promise<MockCache> {
    let store = this.stores.get(name);
    if (!store) {
      store = new MockCache();
      this.stores.set(name, store);
    }
    return store;
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }

  async match(request: Request | string): Promise<Response | undefined> {
    for (const store of this.stores.values()) {
      const hit = await store.match(request);
      if (hit) return hit;
    }
    return undefined;
  }
}

const workerSource = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8');

function createWorkerHarness(options: {
  revision: string;
  buildFiles: string[];
  runtimeFiles: string[];
  offlineFiles?: string[];
  caches?: MockCacheStorage;
  fetchImpl: typeof globalThis.fetch;
}) {
  const caches = options.caches ?? new MockCacheStorage();
  const listeners = new Map<string, (event: unknown) => void>();
  const skipWaiting = vi.fn().mockResolvedValue(undefined);
  const claim = vi.fn().mockResolvedValue(undefined);

  const selfMock = {
    registration: { scope: 'https://day.example.com/' },
    skipWaiting,
    clients: { claim, matchAll: vi.fn().mockResolvedValue([]), openWindow: vi.fn() },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
  };

  const fn = new Function(
    'self',
    'caches',
    'fetch',
    'revision',
    'buildFiles',
    'runtimeFiles',
    'offlineFiles',
    workerSource,
  );
  fn(selfMock, caches, options.fetchImpl, options.revision, options.buildFiles, options.runtimeFiles, options.offlineFiles ?? []);

  async function dispatchLifecycle(type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = [];
    listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  }

  async function dispatchMessage(data: unknown) {
    const waits: Promise<unknown>[] = [];
    listeners.get('message')?.({ data, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  }

  async function dispatchFetch(url: string, init?: { mode?: RequestMode }): Promise<Response | undefined> {
    let responded: Promise<Response | undefined> | undefined;
    const request = new Request(url);
    if (init?.mode) {
      Object.defineProperty(request, 'mode', { value: init.mode });
    }
    listeners.get('fetch')?.({
      request,
      respondWith: (p: Promise<Response | undefined>) => {
        responded = p;
      },
    });
    return responded;
  }

  return { caches, dispatchLifecycle, dispatchFetch, dispatchMessage, skipWaiting, claim };
}

describe('service-worker selective precaching and runtime chunk caching', () => {
  const shellFiles = [
    'index.html',
    'assets/index-aaa11111.js',
    'assets/vendor-react-vvv11111.js',
    'assets/index-ccc11111.css',
    'manifest.webmanifest',
  ];
  const lazyFiles = [
    'assets/CalendarView-cal11111.js',
    'assets/SettingsView-set11111.js',
    'assets/en-US-enu11111.js',
    'assets/zh-CN-zhc11111.js',
  ];

  it('precaches only buildFiles on install and excludes lazy views and locale chunks', async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return new Response(`body:${url}`, { status: 200 });
    });

    const sw = createWorkerHarness({
      revision: 'rev-1',
      buildFiles: shellFiles,
      runtimeFiles: lazyFiles,
      fetchImpl: fetchMock,
    });

    await sw.dispatchLifecycle('install');
    expect(sw.skipWaiting).toHaveBeenCalledTimes(1);

    const shellCache = await sw.caches.open('dailyos-shell:https://day.example.com/:rev-1');
    const cachedUrls = (await shellCache.keys()).map((r) => r.url);
    expect(cachedUrls).toContain('https://day.example.com/index.html');
    expect(cachedUrls).toContain('https://day.example.com/assets/vendor-react-vvv11111.js');
    expect(cachedUrls).not.toContain('https://day.example.com/assets/CalendarView-cal11111.js');
    expect(cachedUrls).not.toContain('https://day.example.com/assets/zh-CN-zhc11111.js');
    expect(fetchMock).toHaveBeenCalledTimes(shellFiles.length);
  });

  it('can reopen in the boot locale and complete recurring tasks offline after the first visit', async () => {
    const recurrence = 'assets/taskRecurrence-rec11111.js';
    const library = 'assets/lib-lun11111.js';
    let online = true;
    const sw = createWorkerHarness({
      revision: 'rev-offline',
      buildFiles: shellFiles,
      runtimeFiles: [...lazyFiles, recurrence, library],
      offlineFiles: [recurrence, library],
      fetchImpl: async () => {
        if (!online) throw new Error('Offline');
        return new Response('asset');
      },
    });
    await sw.dispatchLifecycle('install');
    await sw.dispatchLifecycle('activate');
    await sw.dispatchMessage({ type: 'cache-locale', locale: 'zh-CN' });
    online = false;

    for (const asset of [recurrence, library, 'assets/zh-CN-zhc11111.js']) {
      expect((await sw.dispatchFetch(`https://day.example.com/${asset}`))?.ok).toBe(true);
    }
    await expect(sw.dispatchFetch('https://day.example.com/assets/en-US-enu11111.js')).rejects.toThrow('Offline');
  });

  it('caches visited lazy chunks on demand and serves them offline while rejecting uncached offline chunks', async () => {
    let online = true;
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      if (!online) throw new TypeError('NetworkError when attempting to fetch resource');
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return new Response(`chunk:${url}`, { status: 200 });
    });

    const sw = createWorkerHarness({
      revision: 'rev-1',
      buildFiles: shellFiles,
      runtimeFiles: lazyFiles,
      fetchImpl: fetchMock,
    });
    await sw.dispatchLifecycle('install');
    await sw.dispatchLifecycle('activate');

    // Online fetch caches CalendarView chunk in runtime cache.
    const calendarUrl = 'https://day.example.com/assets/CalendarView-cal11111.js';
    const onlineResponse = await sw.dispatchFetch(calendarUrl);
    expect(await onlineResponse?.text()).toBe(`chunk:${calendarUrl}`);

    // Go offline: previously visited CalendarView chunk is served from cache.
    online = false;
    const offlineCached = await sw.dispatchFetch(calendarUrl);
    expect(await offlineCached?.text()).toBe(`chunk:${calendarUrl}`);

    // Never-visited SettingsView chunk rejects cleanly when offline so LazyViewBoundary handles recovery.
    const uncachedUrl = 'https://day.example.com/assets/SettingsView-set11111.js';
    await expect(sw.dispatchFetch(uncachedUrl)).rejects.toThrow('NetworkError');
  });

  it('reuses unchanged vendor chunks on install and prunes obsolete shell and runtime caches on activate', async () => {
    const caches = new MockCacheStorage();
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return new Response(`v1:${url}`, { status: 200 });
    });

    // Version 1 install + activate + visit CalendarView and en-US
    const sw1 = createWorkerHarness({
      revision: 'rev-1',
      buildFiles: shellFiles,
      runtimeFiles: lazyFiles,
      caches,
      fetchImpl: fetchMock,
    });
    await sw1.dispatchLifecycle('install');
    await sw1.dispatchLifecycle('activate');
    await sw1.dispatchFetch('https://day.example.com/assets/CalendarView-cal11111.js');
    await sw1.dispatchFetch('https://day.example.com/assets/en-US-enu11111.js');

    // Version 2: CalendarView changed hash, vendor-react and en-US stayed unchanged.
    fetchMock.mockClear();
    const sw2 = createWorkerHarness({
      revision: 'rev-2',
      buildFiles: [
        'index.html',
        'assets/index-bbb22222.js',
        'assets/vendor-react-vvv11111.js',
        'assets/index-ccc11111.css',
        'manifest.webmanifest',
      ],
      runtimeFiles: [
        'assets/CalendarView-cal22222.js',
        'assets/SettingsView-set11111.js',
        'assets/en-US-enu11111.js',
        'assets/zh-CN-zhc11111.js',
      ],
      caches,
      fetchImpl: fetchMock,
    });

    await sw2.dispatchLifecycle('install');
    // Unchanged hashed assets (vendor-react + index.css) were reused from cache instead of re-fetched.
    const fetchedUrls = fetchMock.mock.calls.map(([req]) => (typeof req === 'string' ? req : req instanceof URL ? req.href : req.url));
    expect(fetchedUrls).not.toContain('https://day.example.com/assets/vendor-react-vvv11111.js');
    expect(fetchedUrls).not.toContain('https://day.example.com/assets/index-ccc11111.css');
    expect(fetchedUrls).toContain('https://day.example.com/index.html');
    expect(fetchedUrls).toContain('https://day.example.com/assets/index-bbb22222.js');

    await sw2.dispatchLifecycle('activate');

    // Old shell cache was deleted.
    expect(await caches.keys()).not.toContain('dailyos-shell:https://day.example.com/:rev-1');
    expect(await caches.keys()).toContain('dailyos-shell:https://day.example.com/:rev-2');

    // Obsolete CalendarView-cal11111.js was pruned, while unchanged en-US-enu11111.js was retained.
    const runtimeCache = await caches.open('dailyos-chunks:https://day.example.com/');
    const runtimeKeys = (await runtimeCache.keys()).map((r) => r.url);
    expect(runtimeKeys).not.toContain('https://day.example.com/assets/CalendarView-cal11111.js');
    expect(runtimeKeys).toContain('https://day.example.com/assets/en-US-enu11111.js');
  });

  it('uses browser HTTP cache (cache: default) for hashed assets on cold install and activate while reloading unhashed shell files', async () => {
    const requestModes = new Map<string, RequestCache>();
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const req = input instanceof Request ? input : new Request(input);
      requestModes.set(req.url, req.cache);
      return new Response(`body:${req.url}`, { status: 200 });
    });

    const recurrence = 'assets/taskRecurrence-rec11111.js';
    const sw = createWorkerHarness({
      revision: 'rev-cold',
      buildFiles: shellFiles,
      runtimeFiles: [...lazyFiles, recurrence],
      offlineFiles: [recurrence],
      fetchImpl: fetchMock,
    });

    await sw.dispatchLifecycle('install');
    expect(requestModes.get('https://day.example.com/assets/index-aaa11111.js')).toBe('default');
    expect(requestModes.get('https://day.example.com/assets/vendor-react-vvv11111.js')).toBe('default');
    expect(requestModes.get('https://day.example.com/assets/index-ccc11111.css')).toBe('default');
    expect(requestModes.get('https://day.example.com/index.html')).toBe('reload');
    expect(requestModes.get('https://day.example.com/manifest.webmanifest')).toBe('reload');

    await sw.dispatchLifecycle('activate');
    expect(requestModes.get(`https://day.example.com/${recurrence}`)).toBe('default');
  });

  it('lazily runtime-caches non-critical icons on first fetch and serves them offline', async () => {
    let online = true;
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      if (!online) throw new TypeError('Offline');
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return new Response(`icon:${url}`, { status: 200 });
    });

    const runtimeIcons = [
      'icons/png/folven-day/512.png',
      'icons/folven-day-glyph-dark.svg',
    ];
    const sw = createWorkerHarness({
      revision: 'rev-icons',
      buildFiles: shellFiles,
      runtimeFiles: [...lazyFiles, ...runtimeIcons],
      fetchImpl: fetchMock,
    });

    await sw.dispatchLifecycle('install');
    await sw.dispatchLifecycle('activate');

    // Non-critical icons are not eagerly fetched on install.
    const installUrls = fetchMock.mock.calls.map(([req]) => (typeof req === 'string' ? req : req instanceof URL ? req.href : req.url));
    expect(installUrls).not.toContain('https://day.example.com/icons/png/folven-day/512.png');
    expect(installUrls).not.toContain('https://day.example.com/icons/folven-day-glyph-dark.svg');

    // First fetch online caches the icon for this shell revision.
    const iconUrl = 'https://day.example.com/icons/folven-day-glyph-dark.svg';
    const onlineIcon = await sw.dispatchFetch(iconUrl);
    expect(await onlineIcon?.text()).toBe(`icon:${iconUrl}`);

    // Subsequent fetch offline serves the cached icon without hitting the network.
    online = false;
    const offlineIcon = await sw.dispatchFetch(iconUrl);
    expect(await offlineIcon?.text()).toBe(`icon:${iconUrl}`);
  });
});
