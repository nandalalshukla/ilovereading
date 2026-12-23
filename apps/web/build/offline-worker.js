/* global self, caches, Request, fetch, URL */
const { cacheName, assets } = self.__offlineLab;
const cachedPaths = new Set(assets.map(({ url }) => url));

async function checkCache() {
  const cache = await caches.open(cacheName);
  const matches = await Promise.all(assets.map(({ url }) => cache.match(url)));
  return matches.every(Boolean);
}

async function prepareCache() {
  const cache = await caches.open(cacheName);
  await cache.addAll(assets.map(({ url, integrity }) => new Request(url, {
    cache: 'reload',
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    integrity,
  })));
}

self.addEventListener('install', (event) => event.waitUntil(prepareCache()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  const reply = event.ports[0];
  if (!reply || !['offline-lab:check', 'offline-lab:prepare'].includes(event.data)) return;
  event.waitUntil((async () => {
    try {
      let ready = await checkCache();
      if (!ready && event.data === 'offline-lab:prepare') {
        await prepareCache();
        ready = await checkCache();
      }
      reply.postMessage(ready);
    } catch {
      reply.postMessage(false);
    }
  })());
});

async function cachedOrDownload(path, request) {
  const cache = await caches.open(cacheName);
  return (await cache.match(path)) ?? fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && ['/', '/app', '/app/'].includes(url.pathname)) {
    event.respondWith(cachedOrDownload('/index.html', request));
    return;
  }
  if (!url.search && cachedPaths.has(url.pathname)) {
    event.respondWith(cachedOrDownload(url.pathname, request));
  }
});
