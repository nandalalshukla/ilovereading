import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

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
  test.setTimeout(90_000);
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
    await expect(ready(page)).toBeVisible();
    // Checking needs no connection as long as every file is intact.
    await page.getByRole('button', { name: 'Check and repair' }).click();
    await expect(ready(page)).toBeVisible();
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
