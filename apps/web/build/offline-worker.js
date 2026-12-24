/* global self, caches, Request, fetch, URL, crypto, btoa */
const { cacheName, assets } = self.__offlineLab;
const cachedPaths = new Set(assets.map(({ url }) => url));
const parallelDownloads = 6;

async function checkCache() {
  const cache = await caches.open(cacheName);
  const stored = new Set((await cache.keys()).map(({ url }) => new URL(url).pathname));
  return assets.every(({ url }) => stored.has(url));
}

async function isIntact(response, integrity) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
  return integrity === `sha256-${btoa(String.fromCharCode(...digest))}`;
}

async function storeAsset(cache, { url, integrity }) {
  const stored = await cache.match(url);
  if (stored && await isIntact(stored, integrity)) return;
  // A failed replacement must not leave the damaged copy looking available.
  await cache.delete(url);
  const response = await fetch(new Request(url, {
    cache: 'reload',
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    integrity,
  }));
  if (!response.ok) throw new Error('An offline asset could not be downloaded.');
  await cache.put(url, response);
}

// Keeps every verified file, so a retry after a lost connection continues.
async function prepareCache(onProgress) {
  const cache = await caches.open(cacheName);
  const queue = [...assets];
  let savedBytes = 0;
  const totalBytes = assets.reduce((sum, { bytes }) => sum + bytes, 0);
  await Promise.all(Array.from({ length: parallelDownloads }, async () => {
    for (let asset = queue.shift(); asset; asset = queue.shift()) {
      await storeAsset(cache, asset);
      savedBytes += asset.bytes;
      onProgress(savedBytes, totalBytes);
    }
  }));
}

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  const reply = event.ports[0];
  if (!reply || !['offline-lab:check', 'offline-lab:prepare'].includes(event.data)) return;
  event.waitUntil((async () => {
    try {
      if (event.data === 'offline-lab:prepare') {
        await prepareCache((savedBytes, totalBytes) => reply.postMessage({ savedBytes, totalBytes }));
      }
      reply.postMessage(await checkCache());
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
