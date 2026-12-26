/* global self, caches, Request, Response, fetch, URL, crypto, btoa */
const { cacheName, assets } = self.__offlineLab;
const cachePrefix = 'reader-lab-';
const assetsByPath = new Map(assets.map((asset) => [asset.url, asset]));
const totalBytes = assets.reduce((sum, { bytes }) => sum + bytes, 0);
const parallelDownloads = 6;

async function isIntact(response, integrity) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
  return integrity === `sha256-${btoa(String.fromCharCode(...digest))}`;
}

/** Hashes every saved file, because a file that is only present can still be damaged. */
async function checkCache(onProgress = () => undefined) {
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

/** Resolves only with exactly this version's file. The browser rejects any other content. */
async function download({ url, integrity }) {
  const response = await fetch(new Request(url, {
    cache: 'reload',
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    integrity,
  }));
  if (!response.ok) throw new Error('An offline asset could not be downloaded.');
  return response;
}

/** The same file from the version before, if it has not changed since. */
async function unchangedCopy({ url, integrity }, earlierCaches) {
  for (const cache of earlierCaches) {
    const stored = await cache.match(url);
    if (stored && await isIntact(stored.clone(), integrity)) return stored;
  }
  return undefined;
}

/** Returns whether a damaged copy was replaced. */
async function storeAsset(cache, asset, earlierCaches) {
  const stored = await cache.match(asset.url);
  if (stored && await isIntact(stored, asset.integrity)) return false;
  // A failed replacement must not leave the damaged copy looking available.
  await cache.delete(asset.url);
  await cache.put(asset.url, await unchangedCopy(asset, earlierCaches) ?? await download(asset));
  return Boolean(stored);
}

// Keeps every verified file, so a retry after a lost connection continues.
async function fillCache({ earlierCaches = [], onProgress = () => undefined } = {}) {
  const cache = await caches.open(cacheName);
  const queue = [...assets];
  let savedBytes = 0;
  let replaced = 0;
  // The browser may stop a worker whose installation failed, so files on their way are saved first.
  const lanes = await Promise.allSettled(Array.from({ length: parallelDownloads }, async () => {
    for (let asset = queue.shift(); asset; asset = queue.shift()) {
      if (await storeAsset(cache, asset, earlierCaches)) replaced += 1;
      savedBytes += asset.bytes;
      onProgress(savedBytes);
    }
  }));
  const failure = lanes.find(({ status }) => status === 'rejected');
  if (failure) throw failure.reason;
  return replaced;
}

const otherCacheNames = async () => (await caches.keys()).filter((name) => name.startsWith(cachePrefix) && name !== cacheName);

/**
 * An update takes over only with a complete set of its own files. Until then the version before
 * keeps serving its own set, and a failure here leaves it in charge. The browser tries again
 * when the app is opened, and files that arrived are kept.
 */
async function prepareUpdate() {
  const earlierCaches = [];
  for (const name of await otherCacheNames()) {
    const cache = await caches.open(name);
    if ((await cache.keys()).length > 0) earlierCaches.push(cache);
  }
  // Nothing was ever saved, and only the reader decides to download everything.
  if (earlierCaches.length === 0) return;
  await fillCache({ earlierCaches });
  if (await checkCache() !== 'ready') throw new Error('The update could not be saved.');
}

self.addEventListener('install', (event) => event.waitUntil(prepareUpdate()));

// The browser activates an update after the last page of the version before is closed.
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  await self.clients.claim();
  await Promise.all((await otherCacheNames()).map((name) => caches.delete(name)));
})()));

self.addEventListener('message', (event) => {
  const reply = event.ports[0];
  if (!reply || !['offline-lab:check', 'offline-lab:prepare'].includes(event.data)) return;
  const onProgress = (doneBytes) => reply.postMessage({ doneBytes, totalBytes });
  event.waitUntil((async () => {
    try {
      const replaced = event.data === 'offline-lab:prepare' ? await fillCache({ onProgress }) : 0;
      // Reading everything back also covers a write that the browser lost. It is quick, so
      // progress that already reached the end does not start again.
      const state = await checkCache(event.data === 'offline-lab:check' ? onProgress : undefined);
      reply.postMessage({ state, replaced });
    } catch {
      reply.postMessage({ state: 'failed', replaced: 0 });
    }
  })());
});

/** Never serves a damaged copy or a file of another version. The file is downloaded instead, or the request fails. */
async function cachedOrDownload(path) {
  const cache = await caches.open(cacheName);
  const asset = assetsByPath.get(path);
  const stored = await cache.match(path);
  if (stored && await isIntact(stored.clone(), asset.integrity)) return stored;
  if (stored) await cache.delete(path);
  const response = await download(asset);
  // The page gets its file even when there is no room to keep it.
  await cache.put(path, response.clone()).catch(() => undefined);
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && ['/', '/app', '/app/'].includes(url.pathname)) {
    // Without its own start page this version cannot run, so the server's may start instead.
    event.respondWith(cachedOrDownload('/index.html').catch(() => fetch(request)));
    return;
  }
  if (!url.search && assetsByPath.has(url.pathname)) {
    event.respondWith(cachedOrDownload(url.pathname).catch(() => Response.error()));
  }
});
