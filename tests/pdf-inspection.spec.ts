import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test('opens a previously unseen local PDF with no third-party network access', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
  const external: string[] = [];
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await page.goto('/app');

  await page.getByLabel('Local PDF').setInputFiles(fileURLToPath(
    new URL('../apps/web/public/fixtures/single-column.pdf', import.meta.url),
  ));
  await expect(page.getByRole('status').filter({ hasText: 'Page 1 of 2' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Source page 1' })).toBeVisible();
  await expect(page.locator('pre')).toHaveText(
    'A Walk Before Dawn Rain softened the path to the old bridge. Mira stopped to watch the river.',
  );
  await page.getByText('Sample text positions').click();
  await expect(page.getByText('A Walk Before Dawn (54, 525)', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('img', { name: 'Source page 2' })).toBeVisible();
  await expect(page.locator('pre')).toHaveText('Beyond the bridge, a lamp lit the station.');
  await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled();
  expect(external).toEqual([]);
});

test('renders the academic sample figure and recovers after an invalid selection', async ({ page }) => {
  await page.goto('/app');
  await page.getByLabel('Local PDF').setInputFiles({
    name: 'invalid.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('This is not a PDF.'),
  });
  await expect(page.getByRole('alert')).toHaveText('This file is not a PDF.');

  await page.getByRole('button', { name: 'Academic sample' }).click();
  const source = page.getByRole('img', { name: 'Source page 1' });
  await expect(source).toBeVisible();
  await expect(page.locator('pre')).toContainText('F = k x');
  const pixels = await source.evaluate((element: HTMLCanvasElement) => {
    const context = element.getContext('2d');
    if (!context) throw new Error('Missing canvas context');
    return [...context.getImageData(
      Math.floor(element.width * 292 / 480),
      Math.floor(element.height * 290 / 600),
      1, 1,
    ).data];
  });
  expect(pixels).toEqual([64, 110, 166, 255]);
});

test('shows what was filled into a form', async ({ page }) => {
  await page.goto('/app');
  await page.getByLabel('Local PDF').setInputFiles(fileURLToPath(
    new URL('../apps/web/public/fixtures/annotations.pdf', import.meta.url),
  ));
  const source = page.getByRole('img', { name: 'Source page 1' });
  await expect(source).toBeVisible();
  // The entry "420 a month" stands between 54 and 194 points from the left, 140 to 160 from the top.
  await expect.poll(() => source.evaluate((element: HTMLCanvasElement) => {
    const context = element.getContext('2d');
    if (!context) throw new Error('Missing canvas context');
    const scale = element.width / 360;
    const { data } = context.getImageData(54 * scale, 140 * scale, 140 * scale, 20 * scale);
    return data.filter((value, index) => index % 4 === 0 && value < 100).length;
  })).toBeGreaterThan(50);
  await expect(page.locator('pre')).not.toContainText('420');
});
