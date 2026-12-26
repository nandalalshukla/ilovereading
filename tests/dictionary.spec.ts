import { readFile, readdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const shards = '**/dictionary/en/shards/*.bin';

async function open(page: Page) {
  await page.goto('/app#dictionary');
  await expect(page.getByRole('heading', { name: 'Dictionary', level: 2 })).toBeVisible();
}

async function lookUp(page: Page, word: string) {
  await page.getByLabel('Word', { exact: true }).fill(word);
  await page.getByRole('button', { name: 'Look up' }).click();
}

const headword = (page: Page, name: string) => page.getByRole('heading', { name, level: 3, exact: true });

test('shows definitions by part of speech, the base form and the licence', async ({ page }) => {
  await open(page);
  await lookUp(page, 'ran');
  await expect(headword(page, 'run')).toBeVisible();
  await expect(page.getByText('Base form of “ran”')).toBeVisible();
  await expect(page.getByRole('heading', { level: 4 })).toHaveText(['verb']);
  await expect(page.getByText('move fast by using one\'s feet')).toBeVisible();
  await expect(page.getByText('WordNet 3.1, copyright 2011 by Princeton University', { exact: false })).toBeVisible();

  await lookUp(page, 'better');
  await expect(headword(page, 'better')).toBeVisible();
  await page.getByRole('navigation', { name: 'Entries on this page' }).getByRole('button', { name: 'good' }).click();
  await expect(headword(page, 'good')).toBeFocused();
  await expect(headword(page, 'good')).toBeInViewport();

  await lookUp(page, 'children’s');
  await expect(headword(page, 'child')).toBeVisible();

  await page.getByRole('link', { name: 'Read the full licence' }).click();
  await expect(page.getByText('Creative Commons Attribution 4.0 International', { exact: false }).first()).toBeVisible();
});

test('explains a word without an entry apart from a missing dictionary', async ({ page }) => {
  await open(page);
  await lookUp(page, 'brillig');
  await expect(headword(page, 'No entry for “brillig”')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

  await lookUp(page, 'because');
  await expect(headword(page, '“because” is a grammar word')).toBeVisible();
});

test('says there is no word when the input has no letters', async ({ page }) => {
  await open(page);
  for (const input of ['😀', '“…”', '?!']) {
    await lookUp(page, input);
    await expect(headword(page, 'There is no word to look up')).toBeVisible();
    await expect(page.getByText('No entry for')).toHaveCount(0);
    await lookUp(page, 'tree');
    await expect(headword(page, 'tree')).toBeVisible();
  }
});

test('reports a missing pack and recovers on retry', async ({ page }) => {
  await page.route('**/dictionary/en/**', (route) => route.fulfill({ status: 404, body: 'Not found' }));
  await open(page);
  await lookUp(page, 'tree');
  await expect(headword(page, 'The dictionary is not available here')).toBeVisible();
  await expect(page.getByText('missing from this copy of the app')).toBeVisible();

  await page.unroute('**/dictionary/en/**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(headword(page, 'tree')).toBeVisible();
  await expect(page.getByLabel('Word', { exact: true })).toBeFocused();
  await expect(page.getByRole('link', { name: 'Read the full licence' })).toBeVisible();
});

test('reports a pack that cannot be reached', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('link', { name: 'Read the full licence' })).toBeVisible();
  await page.route(shards, (route) => route.abort('internetdisconnected'));
  await lookUp(page, 'tree');
  await expect(page.getByText('could not be downloaded')).toBeVisible();
});

test('shows nothing from a damaged shard', async ({ page }) => {
  const forged = gzipSync(`\n"tree"\t${JSON.stringify({ e: [['tree', 'n', [['forged definition', [], []]]]] })}`);
  await page.route(shards, (route) => route.fulfill({ body: forged, contentType: 'application/octet-stream' }));
  await open(page);
  await lookUp(page, 'tree');
  await expect(headword(page, 'The dictionary files are damaged')).toBeVisible();
  await expect(page.getByText('forged definition')).toHaveCount(0);

  await page.unroute(shards);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(headword(page, 'tree')).toBeVisible();
});

test('does not get the same damaged copy from the browser cache when trying again', async ({ page }) => {
  let requests = 0;
  // Kept for a year by the browser, as the content hash in the address allows.
  await page.route(shards, async (route) => {
    requests += 1;
    if (requests > 1) return route.continue();
    return route.fulfill({
      body: 'damaged', contentType: 'application/octet-stream',
      headers: { 'cache-control': 'public, max-age=31536000, immutable' },
    });
  });
  await open(page);
  await lookUp(page, 'tree');
  await expect(headword(page, 'The dictionary files are damaged')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(headword(page, 'tree')).toBeVisible();
  expect(requests).toBe(2);
});

test('requests only its own pack files and never sends the word', async ({ page, baseURL }) => {
  const requests: string[] = [];
  await open(page);
  await expect(page.getByRole('link', { name: 'Read the full licence' })).toBeVisible();
  page.on('request', (request) => requests.push(`${request.method()} ${request.url()} ${request.postData() ?? ''}`));
  for (const word of ['lighthouse', 'whispering', 'qwertyish']) {
    await lookUp(page, word);
    await expect(page.locator('.dictionary h3').first()).toContainText(word === 'whispering' ? 'whisper' : word);
  }
  expect(requests.length).toBeGreaterThan(0);
  const shardUrl = new RegExp(`^GET ${baseURL}/dictionary/en/shards/\\d{3}-[0-9a-f]{8}\\.bin $`);
  for (const request of requests) expect(request).toMatch(shardUrl);
});

test('works from the keyboard and announces the result', async ({ page }) => {
  await open(page);
  const input = page.getByLabel('Word', { exact: true });
  await input.focus();
  await page.keyboard.type('run');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dictionary').getByRole('status')).toHaveText(/^\d+ senses under run\.$/);
  await expect(input).toBeFocused();

  const more = page.getByRole('button', { name: /^Show all \d+ noun senses of run$/ });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  const fewer = page.getByRole('button', { name: 'Show fewer noun senses of run' });
  await expect(fewer).toBeFocused();
  await expect(fewer).toHaveAttribute('aria-expanded', 'true');
});

test('fits a 360 pixel screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  for (const word of ['run', 'blood-oxygenation level dependent functional magnetic resonance imaging']) {
    await lookUp(page, word);
    await expect(headword(page, word)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  }
});

test('ships every pack file below the host limit', async ({ request }) => {
  const folder = new URL('../apps/web/public/dictionary/en/shards/', import.meta.url);
  const names = await readdir(folder);
  expect(names.length).toBeGreaterThan(100);
  for (const name of names) expect((await readFile(new URL(name, folder))).length).toBeLessThan(1024 * 1024);
  const served = await request.get(`/dictionary/en/shards/${names[0]}`);
  expect(served.headers()['content-encoding']).toBeUndefined();
  expect(await served.body()).toEqual(await readFile(new URL(names[0] ?? '', folder)));
});
