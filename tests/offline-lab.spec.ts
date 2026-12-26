import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { build } from 'vite';

const ready = (page: Page) => page.getByRole('status').filter({ hasText: /^Ready to use offline\./ });
const problem = (page: Page) => page.getByText('Some files saved for offline use are missing or damaged.');

async function saveForOffline(page: Page) {
  await page.goto('/app');
  await page.getByRole('button', { name: 'Save for offline use' }).click();
  await expect(ready(page)).toBeVisible({ timeout: 40_000 });
}

/** Changes one cached file, and only that one. Damage keeps the length, so no size check can find it. */
function changeCachedFile(page: Page, path: string, action: 'damage' | 'delete' | 'read') {
  return page.evaluate(async ({ path, action }) => {
    const name = (await caches.keys()).find((key) => key.startsWith('reader-lab-'));
    if (!name) throw new Error('Nothing is saved for offline use.');
    const cache = await caches.open(name);
    // Writing a file moves it to the end, so the first match has to be picked by name.
    const [url] = (await cache.keys()).map((request) => request.url).filter((url) => url.includes(path)).sort();
    const stored = url && await cache.match(url);
    if (!url || !stored) throw new Error(`${path} is not saved.`);
    const bytes = new Uint8Array(await stored.arrayBuffer());
    const middle = Math.floor(bytes.length / 2);
    if (action === 'delete') await cache.delete(url);
    if (action === 'damage') {
      bytes[middle] = (bytes[middle] ?? 0) ^ 0xff;
      await cache.put(url, new Response(bytes, { headers: stored.headers }));
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return { files: (await cache.keys()).length, size: bytes.length, sha256: Array.from(digest).join() };
  }, { path, action });
}

test('reopens the lab in an offline Chromium profile and recognizes a new local PDF', async ({
  playwright, baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  if (!baseURL) throw new Error("The offline test requires a preview URL.");
  // Cache Storage nests deeply. A profile under the checkout can exceed the
  // Windows path limit, which makes every cache write fail.
  const profile = await mkdtemp(join(tmpdir(), 'reader-'));
  const launch = () => playwright.chromium.launchPersistentContext(profile, {
    ...(testInfo.project.use.launchOptions ?? {}),
    baseURL,
  });

  const online = await launch();
  try {
    const page = await online.newPage();
    await saveForOffline(page);
  } finally {
    await online.close();
  }

  const offline = await launch();
  try {
    await offline.setOffline(true);
    const page = await offline.newPage();
    await page.goto('/app');
    await expect(page.getByRole('heading', { name: 'PDF Reader Lab' })).toBeVisible();
    await expect(ready(page)).toBeVisible({ timeout: 40_000 });
    // Checking needs no connection as long as every file is intact.
    await page.getByRole('button', { name: 'Check and repair' }).click();
    await expect(ready(page)).toBeVisible({ timeout: 40_000 });
    await expect(page.evaluate(async () => {
      try {
        await fetch('/offline-network-probe', { cache: 'no-store' });
        return false;
      } catch {
        return true;
      }
    })).resolves.toBe(true);

    const scan = await readFile(new URL('../apps/web/public/fixtures/clean-scan.pdf', import.meta.url));
    // Give the local file its own bytes while preserving the scan ground truth.
    const buffer = Buffer.concat([scan, Buffer.from('% Offline test scan copy\n')]);
    await page.getByLabel('Local PDF').setInputFiles({
      name: 'private-cold-start.pdf',
      mimeType: 'application/pdf',
      buffer,
    });
    await expect(page.getByRole('img', { name: 'Source page 1' })).toBeVisible();
    const ocr = page.getByRole('region', { name: 'English OCR' });
    await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: 30_000 });
    await expect(ocr.locator('pre')).toHaveText('THE RIVER IS CALM THE BRIDGE IS CLEAR');

    // The same unseen scan has to reflow in the reader, and the dictionary has to answer.
    await page.getByRole('link', { name: 'Reader', exact: true }).click();
    await page.getByLabel('Open a PDF').setInputFiles({ name: 'private-cold-start.pdf', mimeType: 'application/pdf', buffer });
    await expect(page.getByRole('group', { name: 'Book text' })).toContainText('THE RIVER IS CALM', { timeout: 30_000 });
    await page.getByRole('link', { name: 'Dictionary', exact: true }).click();
    await page.getByRole('searchbox').or(page.getByRole('textbox')).fill('rivers');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dictionary')).toContainText('stream');
  } finally {
    await offline.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  }
});

test('keeps focus on the setup button from start to finish', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/app');
  await page.getByRole('button', { name: 'Save for offline use' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Saving…' })).toBeFocused();
  await expect(ready(page)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('button', { name: 'Check and repair' })).toBeFocused();
});

test('detects a missing cached model and repairs it online', async ({ page }) => {
  test.setTimeout(60_000);
  await saveForOffline(page);
  await changeCachedFile(page, 'eng.traineddata', 'delete');
  await page.reload();
  await expect(problem(page)).toBeVisible();
  await expect(ready(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Repair saved files' }).click();
  await expect(ready(page)).toBeVisible({ timeout: 40_000 });
});

for (const path of ['eng.traineddata', '/dictionary/en/shards/']) {
  test(`detects one damaged file and replaces it, ${path}`, async ({ page, context }) => {
    test.setTimeout(60_000);
    await saveForOffline(page);
    const intact = await changeCachedFile(page, path, 'read');
    await changeCachedFile(page, path, 'damage');
    const damaged = await changeCachedFile(page, path, 'read');
    expect(damaged).toMatchObject({ files: intact.files, size: intact.size });
    expect(damaged.sha256).not.toBe(intact.sha256);

    await page.reload();
    await expect(problem(page)).toBeVisible();
    await expect(ready(page)).toHaveCount(0);

    // Without a connection the repair fails, and must not claim otherwise now or after a reload.
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Repair saved files' }).click();
    await expect(page.getByText('Not all files could be saved.')).toBeVisible();
    await page.reload();
    await expect(problem(page)).toBeVisible();

    await context.setOffline(false);
    await page.getByRole('button', { name: 'Repair saved files' }).click();
    await expect(ready(page)).toBeVisible({ timeout: 40_000 });
    expect(await changeCachedFile(page, path, 'read')).toEqual(intact);
    await page.reload();
    await expect(ready(page)).toBeVisible();
  });
}

test('checks again on request and says what it replaced', async ({ page }) => {
  test.setTimeout(60_000);
  await saveForOffline(page);
  await changeCachedFile(page, 'eng.traineddata', 'damage');
  await page.getByRole('button', { name: 'Check and repair' }).click();
  await expect(ready(page)).toHaveText('Ready to use offline. One damaged file was replaced.', { timeout: 40_000 });
  await page.getByRole('button', { name: 'Check and repair' }).click();
  await expect(ready(page)).toHaveText('Ready to use offline. Every file was checked and none is damaged.', { timeout: 40_000 });
});

test('a lookup never uses a damaged cached file and gets a new copy when it can', async ({ page, context }) => {
  test.setTimeout(60_000);
  await saveForOffline(page);
  await page.goto('/app#dictionary');
  await page.getByLabel('Word', { exact: true }).fill('river');
  const responses: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/shards/')) responses.push(new URL(response.url()).pathname);
  });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'river', level: 3, exact: true })).toBeVisible();
  const [shard = ''] = responses;
  expect(shard).toMatch(/^\/dictionary\/en\/shards\//);
  const intact = await changeCachedFile(page, shard, 'read');

  await changeCachedFile(page, shard, 'damage');
  await context.setOffline(true);
  await page.reload();
  await page.getByLabel('Word', { exact: true }).fill('river');
  await page.keyboard.press('Enter');
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  await expect(page.getByRole('heading', { name: 'river', level: 3, exact: true })).toHaveCount(0);

  await context.setOffline(false);
  await retry.click();
  await expect(page.getByRole('heading', { name: 'river', level: 3, exact: true })).toBeVisible();
  expect(await changeCachedFile(page, shard, 'read')).toEqual(intact);
});

test.describe('after the app was updated', () => {
  const titles = { old: 'PDF Reader Lab', next: 'PDF Reader Lab, next version' };
  const updateNote = 'A new version of this app is saved too.';
  let folder = '';
  const builds = { old: '', next: '' };

  /** Two real builds that differ in one source file. */
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    folder = await mkdtemp(join(tmpdir(), 'reader-versions-'));
    const root = fileURLToPath(new URL('../apps/web', import.meta.url));
    for (const version of ['old', 'next'] as const) {
      builds[version] = join(folder, version);
      await build({
        root, logLevel: 'error',
        build: { outDir: builds[version], emptyOutDir: true },
        plugins: [{
          name: 'version-title',
          enforce: 'pre',
          transform: (code: string, id: string) => (
            id.replaceAll('\\', '/').endsWith('/src/main.tsx') ? code.replace(titles.old, titles[version]) : undefined
          ),
        }],
      });
    }
  });

  test.afterAll(async () => { await rm(folder, { recursive: true, force: true, maxRetries: 5 }); });

  /** A web server whose content can be replaced and whose connection can be cut. */
  async function startSite() {
    const types: Record<string, string> = {
      '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.pdf': 'application/pdf',
    };
    const site = {
      version: 'old' as 'old' | 'next',
      /** Answers this many more requests. */
      remaining: Infinity,
      served: [] as string[],
      url: '',
      stop: () => new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
    };
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? '/', 'http://localhost');
      // The browser may ask for the worker at any time, so it does not count.
      if (pathname !== '/reader-lab-sw.js' && --site.remaining < 0) {
        request.socket.destroy();
        return;
      }
      const path = ['/', '/app'].includes(pathname) ? '/index.html' : pathname;
      readFile(join(builds[site.version], path)).then((bytes) => {
        if (pathname !== '/reader-lab-sw.js') site.served.push(pathname);
        response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(bytes);
      }, () => response.writeHead(404).end());
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    site.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/app`;
    return site;
  }

  const title = (page: Page, version: keyof typeof titles) => page.getByRole('heading', { name: titles[version], level: 1, exact: true });
  const savedVersions = (page: Page) => page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith('reader-lab-'));
    return Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).length));
  });
  const scripts = async (version: keyof typeof titles) => (await readdir(join(builds[version], 'assets'))).map((name) => `/assets/${name}`);

  /** The browser takes a moment to notice that the last tab is gone. A tab opened before that keeps the old version. */
  async function openNext(page: Page, url: string) {
    await expect(async () => {
      await page.goto('about:blank');
      await page.waitForTimeout(500);
      await page.goto(url);
      await expect(title(page, 'next')).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
  }

  async function saveSite(page: Page, url: string) {
    await page.goto(url);
    await page.getByRole('button', { name: 'Save for offline use' }).click();
    await expect(ready(page)).toBeVisible({ timeout: 40_000 });
  }

  test('each version keeps to its own files until every tab of the old one is closed', async ({ context, page }) => {
    test.setTimeout(120_000);
    const site = await startSite();
    try {
      await saveSite(page, site.url);
      const [files] = await savedVersions(page);

      site.version = 'next';
      site.served = [];
      await page.reload();
      await expect(ready(page)).toContainText(updateNote, { timeout: 40_000 });
      await expect(title(page, 'old')).toBeVisible();
      expect(await savedVersions(page)).toEqual([files, files]);
      // Only what the update changed was downloaded.
      const unchanged = new Set(await scripts('old'));
      expect(site.served.filter((path) => !path.startsWith('/assets/') || unchanged.has(path))).toEqual(['/index.html']);

      // Parts loaded later belong to the old version too, although the server no longer has them.
      const second = await context.newPage();
      await second.goto(site.url);
      await expect(title(second, 'old')).toBeVisible();
      await page.close();
      await second.getByRole('link', { name: 'Dictionary', exact: true }).click();
      await expect(second.getByRole('heading', { name: 'Dictionary', level: 2 })).toBeVisible();
      expect(site.served.filter((path) => path.includes('dictionary-panel') && unchanged.has(path))).toEqual([]);
      expect(await savedVersions(second)).toEqual([files, files]);

      await site.stop();
      const third = await context.newPage();
      await second.close();
      await openNext(third, site.url);
      await expect(ready(third)).toHaveText('Ready to use offline.');
      await expect.poll(() => savedVersions(third)).toEqual([files]);
      await third.goto(`${site.url}#reader`);
      await third.getByRole('button', { name: 'Sample novel' }).click();
      await expect(third.getByRole('group', { name: 'Book text' })).toContainText('Lamplighter');
    } finally {
      await site.stop();
    }
  });

  test('an update that is cut off leaves the old version whole and continues later', async ({ page, context }) => {
    test.setTimeout(120_000);
    const site = await startSite();
    try {
      await saveSite(page, site.url);
      site.version = 'next';
      site.served = [];
      site.remaining = 2;
      const failed = page.evaluate(async () => {
        const registration = (await navigator.serviceWorker.getRegistration())!;
        const worker = new Promise<ServiceWorker>((resolve) => {
          registration.addEventListener('updatefound', () => resolve(registration.installing!), { once: true });
        });
        await registration.update();
        const installing = await worker;
        return new Promise<string>((resolve) => {
          const look = () => { if (installing.state !== 'installing') resolve(installing.state); };
          installing.addEventListener('statechange', look);
          look();
        });
      });
      expect(await failed).toBe('redundant');
      const arrived = [...site.served];
      expect(arrived).toHaveLength(2);

      // Still without a connection, the old version starts and tells the truth.
      await page.reload();
      await expect(title(page, 'old')).toBeVisible();
      await expect(ready(page)).toHaveText('Ready to use offline.');
      await page.getByRole('link', { name: 'Storage', exact: true }).click();
      await expect(page.getByLabel('Add a PDF')).toBeEnabled();

      site.remaining = Infinity;
      site.served = [];
      await page.reload();
      await expect(ready(page)).toContainText(updateNote, { timeout: 40_000 });
      expect(site.served.filter((path) => arrived.includes(path))).toEqual([]);

      await site.stop();
      const next = await context.newPage();
      await page.close();
      await openNext(next, site.url);
      await expect(ready(next)).toHaveText('Ready to use offline.');
    } finally {
      await site.stop();
    }
  });

  test('an update downloads nothing for somebody who saved nothing', async ({ page }) => {
    test.setTimeout(60_000);
    const site = await startSite();
    try {
      await page.goto(site.url);
      // A setup that lost its connection at once leaves a worker without any file.
      await page.evaluate(async () => {
        await navigator.serviceWorker.register('/reader-lab-sw.js', { updateViaCache: 'none' });
        await navigator.serviceWorker.ready;
      });
      expect(await savedVersions(page)).toEqual([]);
      site.version = 'next';
      site.served = [];
      expect(await page.evaluate(async () => {
        const registration = (await navigator.serviceWorker.getRegistration())!;
        await registration.update();
        const worker = registration.installing ?? registration.waiting;
        await new Promise<void>((resolve) => {
          const look = () => { if (!worker || worker.state !== 'installing') resolve(); };
          worker?.addEventListener('statechange', look);
          look();
        });
        return Boolean(worker);
      })).toBe(true);
      expect(site.served).toEqual([]);
    } finally {
      await site.stop();
    }
  });
});
