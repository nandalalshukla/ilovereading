import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const cleanScan = fileURLToPath(new URL('../apps/web/public/fixtures/clean-scan.pdf', import.meta.url));
const mixedScan = fileURLToPath(new URL('../apps/web/public/fixtures/mixed-scan.pdf', import.meta.url));
const expectedScanText = 'THE RIVER IS CALM THE BRIDGE IS CLEAR';
const ocrTimeout = 20_000;

async function observeNetwork(context: BrowserContext, baseURL: string | undefined) {
  if (!baseURL) throw new Error('A preview origin is required for the OCR network check.');
  const origin = new URL(baseURL).origin;
  const observations = {
    blockedRequests: [] as string[],
    modelRequests: [] as string[],
    blockModel: false,
    holdModelUntil: undefined as Promise<void> | undefined,
  };
  await context.route(/^https?:\/\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== 'GET' || request.postData() !== null) {
      observations.blockedRequests.push(request.url());
      await route.abort();
      return;
    }
    if (url.pathname.includes('eng.traineddata')) {
      observations.modelRequests.push(url.pathname);
      if (observations.holdModelUntil) {
        await observations.holdModelUntil;
        // Cancelling the OCR may already have aborted the fetch.
        await route.abort().catch(() => undefined);
        return;
      }
      if (observations.blockModel) {
        await route.abort();
        return;
      }
    }
    await route.continue();
  });
  return observations;
}

test('recognizes a raster-only local PDF using the same-origin English model', async ({ page, baseURL }) => {
  const network = await observeNetwork(page.context(), baseURL);
  await page.goto('/app');
  await page.getByLabel('Local PDF').setInputFiles(cleanScan);

  const source = page.getByRole('img', { name: 'Source page 1' });
  await expect(source).toBeVisible();
  await expect(page.getByText(/No selectable text was found/)).toBeVisible();
  const ocr = page.getByRole('region', { name: 'English OCR' });
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toHaveText(expectedScanText);
  await ocr.getByText('Sample OCR word positions', { exact: true }).click();
  const firstWord = await ocr.getByRole('listitem').first().innerText();
  const bounds = /^THE \((?<left>\d+), (?<top>\d+) to (?<right>\d+), (?<bottom>\d+)\), confidence (?<confidence>\d+)%$/i.exec(firstWord)?.groups;
  expect(bounds).toBeDefined();
  const { width, height } = await source.evaluate((canvas: HTMLCanvasElement) => ({
    width: canvas.width,
    height: canvas.height,
  }));
  expect(Number(bounds?.left)).toBeLessThan(Number(bounds?.right));
  expect(Number(bounds?.top)).toBeLessThan(Number(bounds?.bottom));
  expect(Number(bounds?.right)).toBeLessThanOrEqual(width);
  expect(Number(bounds?.bottom)).toBeLessThanOrEqual(height);
  expect(Number(bounds?.confidence)).toBeLessThanOrEqual(100);
  expect(network.modelRequests.length).toBeGreaterThan(0);
  expect(network.blockedRequests).toEqual([]);
});

test('uses the digital layer until forced and classifies raster and blank pages independently', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const network = await observeNetwork(page.context(), baseURL);
  await page.goto('/app');
  await page.getByLabel('Local PDF').setInputFiles(mixedScan);

  const ocr = page.getByRole('region', { name: 'English OCR' });
  const forceOcr = ocr.getByRole('button', { name: 'Run English OCR', exact: true });
  const nextPage = page.getByRole('button', { name: 'Next page' });
  await expect(page.getByText('The station is open.', { exact: true })).toBeVisible();
  await expect(ocr.getByText('Digital text found. Automatic OCR was skipped.', { exact: true })).toBeVisible();
  await expect(forceOcr).toBeEnabled();
  await expect(ocr.locator('pre')).toHaveCount(0);
  expect(network.modelRequests).toEqual([]);

  await forceOcr.click();
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toContainText(/The station is open/i);

  await nextPage.click();
  await expect(page.getByRole('img', { name: 'Source page 2' })).toBeVisible();
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toHaveText(expectedScanText);

  await nextPage.click();
  await expect(page.getByRole('img', { name: 'Source page 3' })).toBeVisible();
  await expect(page.getByText('Field notes', { exact: true })).toBeVisible();
  await expect(ocr.getByText('OCR is limited to the raster region. Digital text is shown separately.')).toBeVisible();
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toHaveText(expectedScanText);
  await ocr.getByText('Sample OCR word positions', { exact: true }).click();
  const firstWord = await ocr.getByRole('listitem').first().innerText();
  const position = /^THE \((\d+), (\d+) to (\d+), (\d+)\)/.exec(firstWord);
  expect(position).not.toBeNull();
  // The mixed fixture's raster occupies this area in the 960×1200 source preview.
  expect(Number(position?.[1])).toBeGreaterThanOrEqual(74);
  expect(Number(position?.[2])).toBeGreaterThanOrEqual(293);
  expect(Number(position?.[3])).toBeLessThanOrEqual(886);
  expect(Number(position?.[4])).toBeLessThanOrEqual(500);

  await nextPage.click();
  await expect(page.getByRole('img', { name: 'Source page 4' })).toBeVisible();
  await expect(ocr.getByText(
    'No raster images or usable digital text were found. Automatic OCR was skipped.',
    { exact: true },
  )).toBeVisible();
  await expect(forceOcr).toBeEnabled();
  await expect(ocr.locator('pre')).toHaveCount(0);
  expect(network.blockedRequests).toEqual([]);
});

test('keeps the source visible when the English model is unavailable and recovers on retry', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const network = await observeNetwork(page.context(), baseURL);
  network.blockModel = true;
  await page.goto('/app');
  await page.getByLabel('Local PDF').setInputFiles(cleanScan);

  const ocr = page.getByRole('region', { name: 'English OCR' });
  await expect(ocr.getByRole('alert')).toBeVisible({ timeout: ocrTimeout });
  await expect(page.getByRole('img', { name: 'Source page 1' })).toBeVisible();
  expect(network.modelRequests.length).toBeGreaterThan(0);

  network.blockModel = false;
  await ocr.getByRole('button', { name: 'Run English OCR', exact: true }).click();
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toHaveText(expectedScanText);
  await expect(ocr.getByRole('alert')).toHaveCount(0);
  expect(network.blockedRequests).toEqual([]);
});

test('cancels a pending model load and recognizes the page on retry', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const network = await observeNetwork(page.context(), baseURL);
  let releaseModel: () => void = () => undefined;
  network.holdModelUntil = new Promise<void>((resolve) => { releaseModel = resolve; });

  await page.goto('/app');
  const ocr = page.getByRole('region', { name: 'English OCR' });
  try {
    await page.getByLabel('Local PDF').setInputFiles(cleanScan);
    await expect.poll(() => network.modelRequests.length, { timeout: ocrTimeout }).toBe(1);
    await ocr.getByRole('button', { name: 'Cancel OCR', exact: true }).click();
    await expect(ocr.getByRole('status')).toHaveText('OCR cancelled.');
    await expect(page.getByRole('img', { name: 'Source page 1' })).toBeVisible();
    await expect(ocr.locator('pre')).toHaveCount(0);
  } finally {
    network.holdModelUntil = undefined;
    releaseModel();
  }

  await ocr.getByRole('button', { name: 'Run English OCR', exact: true }).click();
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toHaveText(expectedScanText);
  expect(network.modelRequests).toHaveLength(2);
  expect(network.blockedRequests).toEqual([]);
});

test('recognizes the noisy print scan and the sideways scan after source rotation', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const network = await observeNetwork(page.context(), baseURL);
  await page.goto('/app');
  const ocr = page.getByRole('region', { name: 'English OCR' });
  await page.getByRole('button', { name: 'Noisy scan sample', exact: true }).click();
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toHaveText(expectedScanText);

  await page.getByRole('button', { name: 'Rotated scan sample', exact: true }).click();
  const source = page.getByRole('img', { name: 'Source page 1' });
  await expect(source).toBeVisible();
  await page.getByRole('button', { name: 'Rotate source left', exact: true }).click();
  await expect(page.getByText('Preview rotated 90° left', { exact: true })).toBeVisible();
  await expect(source).toBeVisible();
  expect(await source.evaluate((canvas: HTMLCanvasElement) => canvas.width > canvas.height)).toBe(true);
  await expect(ocr.getByRole('status')).toHaveText('OCR complete.', { timeout: ocrTimeout });
  await expect(ocr.locator('pre')).toHaveText(expectedScanText);
  expect(network.blockedRequests).toEqual([]);
});
