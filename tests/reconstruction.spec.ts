import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** What a careful host would send. The picture decoders of PDF.js are WebAssembly. */
const policy = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "connect-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "font-src 'self' blob: data:", "object-src 'none'", "base-uri 'self'",
].join('; ');

const stage = (page: Page) => page.getByRole('group', { name: 'Book text' });

/** Opens a fixture in the reader under that policy and shows the whole book in one scroll. */
async function read(page: Page, name: string) {
  const outside: string[] = [];
  const problems: string[] = [];
  page.on('console', (message) => {
    // Tesseract writes its notes on the resolution of a page as errors.
    if (message.type() === 'error' && !/^(?:Estimating resolution|Warning: Invalid resolution)/.test(message.text())) problems.push(message.text());
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') {
      outside.push(url.href);
      return route.abort();
    }
    const response = await route.fetch();
    return route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
  });
  await page.goto('/app#reader');
  await page.getByLabel('Open a PDF').setInputFiles(fileURLToPath(new URL(`../apps/web/public/fixtures/${name}`, import.meta.url)));
  await expect(page.locator('.reflow-progress').getByRole('status')).toContainText(/Pages? 1/, { timeout: 90_000 });
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Text and layout' });
  await panel.getByRole('radio', { name: 'Scroll', exact: true }).check({ force: true });
  await panel.getByRole('button', { name: 'Close' }).click();
  return { outside, problems };
}

test('reads JPEG 2000, JBIG2 and 600-dpi scans and marks a picture that cannot be decoded', async ({ page }) => {
  test.setTimeout(120_000);
  const { outside, problems } = await read(page, 'scan-formats.pdf');
  const text = await stage(page).innerText();
  expect(text.match(/THE RIVER IS CALM|THE BRIDGE IS CLEAR/g)).toEqual(
    [0, 1, 2].flatMap(() => ['THE RIVER IS CALM', 'THE BRIDGE IS CLEAR']),
  );
  expect(text).toContain('half of the picture never arrived.');
  expect(text).toContain('A picture on PDF page 4 could not be read, so it is missing here.');
  expect(outside).toEqual([]);
  expect(problems).toEqual([]);
});

test('reads text that needs a character map or the Symbol font', async ({ page }) => {
  const { outside, problems } = await read(page, 'borrowed-fonts.pdf');
  const text = await stage(page).innerText();
  expect(text).toContain('昨年の冬、古い橋が大水で壊れた。');
  expect(text).toContain('called αβγ');
  expect(outside).toEqual([]);
  expect(problems).toEqual([]);
});
