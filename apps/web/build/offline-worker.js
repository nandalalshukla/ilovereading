/* global self, caches, Request, fetch, URL, crypto, btoa */
const { cacheName, assets } = self.__offlineLab;
const assetsByPath = new Map(assets.map((asset) => [asset.url, asset]));
const totalBytes = assets.reduce((sum, { bytes }) => sum + bytes, 0);
const parallelDownloads = 6;

async function isIntact(response, integrity) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
  return integrity === `sha256-${btoa(String.fromCharCode(...digest))}`;
}

/** Hashes every saved file, because a file that is only present can still be damaged. */
async function checkCache(onProgress) {
  const cache = await caches.open(cacheName);
  let checkedBytes = 0;
  let missing = 0;
  let damaged = 0;
  for (const { url, bytes, integrity } of assets) {
    const stored = await cache.match(url);
    if (!stored) missing += 1;
    else if (!await isIntact(stored, integrity)) damaged += 1;
    checkedBytes += bytes;
    onProgress(checkedBytes);
  }
  if (missing === assets.length) return 'empty';
  return missing + damaged > 0 ? 'incomplete' : 'ready';
}

/** Returns whether a damaged copy was replaced. */
async function storeAsset(cache, { url, integrity }) {
  const stored = await cache.match(url);
  if (stored && await isIntact(stored, integrity)) return false;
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
  return Boolean(stored);
}

// Keeps every verified file, so a retry after a lost connection continues.
async function prepareCache(onProgress) {
  const cache = await caches.open(cacheName);
  const queue = [...assets];
  let savedBytes = 0;
  let replaced = 0;
  await Promise.all(Array.from({ length: parallelDownloads }, async () => {
    for (let asset = queue.shift(); asset; asset = queue.shift()) {
      if (await storeAsset(cache, asset)) replaced += 1;
      savedBytes += asset.bytes;
      onProgress(savedBytes);
    }
  }));
  return replaced;
}

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  const reply = event.ports[0];
  if (!reply || !['offline-lab:check', 'offline-lab:prepare'].includes(event.data)) return;
  const onProgress = (doneBytes) => reply.postMessage({ doneBytes, totalBytes });
  event.waitUntil((async () => {
    try {
      const replaced = event.data === 'offline-lab:prepare' ? await prepareCache(onProgress) : 0;
      // Reading everything back also covers a write that the browser lost. It is quick, so
      // progress that already reached the end does not start again.
      const state = await checkCache(event.data === 'offline-lab:check' ? onProgress : () => undefined);
      reply.postMessage({ state, replaced });
    } catch {
      reply.postMessage({ state: 'failed', replaced: 0 });
    }
  })());
});

/** Never serves a damaged copy. A damaged or missing one is replaced from the network, or the request fails. */
async function cachedOrDownload(path, request) {
  const cache = await caches.open(cacheName);
  const asset = assetsByPath.get(path);
  const stored = await cache.match(path);
  if (stored && await isIntact(stored.clone(), asset.integrity)) return stored;
  try {
    await storeAsset(cache, asset);
    const saved = await cache.match(path);
    if (saved) return saved;
  } catch {
    // Offline, or the server already has a newer version. The plain request settles which.
  }
  return fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && ['/', '/app', '/app/'].includes(url.pathname)) {
    event.respondWith(cachedOrDownload('/index.html', request));
    return;
  }
  if (!url.search && assetsByPath.has(url.pathname)) {
    event.respondWith(cachedOrDownload(url.pathname, request));
  }
});
