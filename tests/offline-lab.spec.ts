import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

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
    await page.goto('/app');
    await page.getByRole('button', { name: 'Prepare offline lab' }).click();
    await expect(page.getByText('Offline lab assets are available.', { exact: true }))
      .toBeVisible({ timeout: 25_000 });
  } finally {
    await online.close();
  }

  const offline = await launch();
  try {
    await offline.setOffline(true);
    const page = await offline.newPage();
    await page.goto('/app');
    await expect(page.getByRole('heading', { name: 'PDF Reader Lab' })).toBeVisible();
    await expect(page.getByText('Offline lab assets are available.', { exact: true })).toBeVisible();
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
    await expect(page.locator('.lab-view')).toContainText('stream');
  } finally {
    await offline.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  }
});

test('detects a missing cached model and repairs the lab assets online', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/app');
  const setup = page.getByRole('button', { name: 'Prepare offline lab' });
  const ready = page.getByText('Offline lab assets are available.', { exact: true });
  await setup.click();
  await expect(ready).toBeVisible({ timeout: 25_000 });

  expect(await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith('reader-lab-'));
    if (!name) return false;
    const cache = await caches.open(name);
    const model = (await cache.keys()).find(({ url }) => url.includes('eng.traineddata'));
    return model ? cache.delete(model) : false;
  })).toBe(true);

  await page.reload();
  await expect(ready).toHaveCount(0);
  await setup.click();
  await expect(ready).toBeVisible({ timeout: 25_000 });
});

test('replaces a damaged cached file when setup runs again', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/app');
  const setup = page.getByRole('button', { name: 'Prepare offline lab' });
  const ready = page.getByText('Offline lab assets are available.', { exact: true });
  await setup.click();
  await expect(ready).toBeVisible({ timeout: 25_000 });

  const inCache = (action: 'damage' | 'read') => page.evaluate(async (action) => {
    const cache = await caches.open((await caches.keys()).find((key) => key.startsWith('reader-lab-'))!);
    const requests = await cache.keys();
    const shard = requests.find(({ url }) => url.includes('/dictionary/en/shards/'))!;
    if (action === 'damage') {
      await cache.put(shard, new Response('damaged'));
      // A missing file is what makes setup available again.
      await cache.delete(requests.find(({ url }) => url.includes('THIRD-PARTY'))!);
    }
    return (await (await cache.match(shard))!.blob()).size;
  }, action);
  expect(await inCache('damage')).toBe(7);

  await page.reload();
  await setup.click();
  await expect(ready).toBeVisible({ timeout: 25_000 });
  expect(await inCache('read')).toBeGreaterThan(1000);
});
