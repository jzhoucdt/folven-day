// The Vite build supplies the revision and the shell, runtime, and offline asset lists.
const scope = self.registration.scope;
const cachePrefix = `dailyos-shell:${scope}:`;
const cacheName = `${cachePrefix}${revision}`;
const runtimeCacheName = `dailyos-chunks:${scope}`;
const shellUrl = new URL('index.html', scope).href;
const assets = new Set(buildFiles.map((file) => new URL(file, scope).href));
const runtimeAssets = new Set(
  (typeof runtimeFiles !== 'undefined' ? runtimeFiles : []).map((file) => new URL(file, scope).href),
);
const hashedAssetPattern = /^assets\/.*-[A-Za-z0-9_-]{6,}\.(?:js|css)$/;
const iconAssetPattern = /^icons\/.+\.(?:svg|png|ico|webp)$/i;

async function cacheAsset(cache, url, requestCache = 'reload') {
  const hashed = isHashedAsset(new URL(url));
  const reused = hashed && await caches.match(url);
  const response = reused || await fetch(new Request(url, { cache: hashed ? 'default' : requestCache }));
  if (!response.ok) throw new Error(`Failed to precache ${url}: ${response.status}`);
  await cache.put(url, response);
}

function isHashedAsset(url) {
  const root = new URL(scope);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return false;
  const route = url.pathname.slice(root.pathname.length);
  return hashedAssetPattern.test(route);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await Promise.all([...assets].map((url) => cacheAsset(cache, url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    if (keys.includes(runtimeCacheName)) {
      const runtimeCache = await caches.open(runtimeCacheName);
      const cachedRequests = await runtimeCache.keys();
      await Promise.all(
        cachedRequests
          .filter((request) => !runtimeAssets.has(request.url) && !assets.has(request.url))
          .map((request) => runtimeCache.delete(request)),
      );
    }
    await self.clients.claim();
    if (offlineFiles.length) {
      const runtimeCache = await caches.open(runtimeCacheName);
      await Promise.all(offlineFiles.map((file) => cacheAsset(runtimeCache, new URL(file, scope).href)));
    }
  })());
});

self.addEventListener('message', (event) => {
  const { type, locale } = event.data ?? {};
  if (type !== 'cache-locale' || (locale !== 'en-US' && locale !== 'zh-CN')) return;
  const localeUrl = [...runtimeAssets].find((url) => url.startsWith(new URL(`assets/${locale}-`, scope).href));
  if (!localeUrl) return;
  event.waitUntil(caches.open(runtimeCacheName).then((cache) => cacheAsset(cache, localeUrl, 'default')));
});

self.addEventListener('notificationclick', (event) => {
  if (!event.notification.tag.startsWith('dailyos-task-')) return;
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => client.url.startsWith(scope));
    if (existing) await existing.focus();
    else await self.clients.openWindow(scope);
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const root = new URL(scope);
  const route = url.pathname.slice(root.pathname.length);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname) ||
      /^(?:api|files|ws)(?:\/|$)/.test(route) ||
      /^\/(?:api|files|ws)(?:\/|$)/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(cacheName).then((cache) => cache.put(shellUrl, copy));
          }
          return response;
        })
        .catch(() => caches.open(cacheName).then((cache) => cache.match(shellUrl))),
    );
  } else if (assets.has(url.href)) {
    event.respondWith(caches.open(cacheName).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    }));
  } else if (runtimeAssets.has(url.href) || hashedAssetPattern.test(route) || iconAssetPattern.test(route)) {
    // Icon URLs are not hashed, so their cached responses must expire with the shell revision.
    const cacheKey = iconAssetPattern.test(route) ? cacheName : runtimeCacheName;
    event.respondWith(caches.open(cacheKey).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    }));
  }
});
