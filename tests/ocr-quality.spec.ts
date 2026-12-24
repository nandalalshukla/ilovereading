import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { NormBox, TextRun } from '../apps/web/src/document/model.ts';
import { errorRates } from '../apps/web/src/ocr/quality/error-rates.ts';
import { openCorpusFile, openInHarness, readCorpus, serveHarness } from '../fixtures/ocr/harness-server.ts';

// Exercises the canonical OCR pipeline before the reader uses it. The full measurement
// across resolutions is `node fixtures/ocr/measure.ts`.
test.describe.configure({ timeout: 120_000 });

let server: Awaited<ReturnType<typeof serveHarness>>;
test.beforeAll(async () => {
  const { project, workerIndex } = test.info();
  server = await serveHarness(join(project.outputDir, `ocr-harness-${workerIndex}`));
});
test.afterAll(() => server?.close());
test.beforeEach(({ page }) => page.goto(server.url));

const fixture = (path: string) => readFile(new URL(path, import.meta.url));
const joined = (runs: readonly TextRun[]) => runs.map(({ text }) => text).join(' ');

for (const name of ['clean-book', 'low-resolution', 'noisy-faded', 'skewed', 'two-column']) {
  test(`reads the ${name} page within 2% character errors`, async ({ page }) => {
    const item = (await readCorpus()).find((entry) => entry.name === name);
    if (!item) throw new Error(`Missing corpus entry ${name}`);
    await openCorpusFile(page, item);
    const { page: result, error } = await page.evaluate(() => window.ocrHarness.read(1));
    expect(error).toBeNull();
    expect(errorRates(item.text, result.runs.map(({ text }) => text)).cer).toBeLessThanOrEqual(0.02);
    expect(result.warnings).toEqual([]);
  });
}

test('recovers text under a dark gutter shadow', async ({ page }) => {
  const item = (await readCorpus()).find(({ name }) => name === 'two-column');
  if (!item) throw new Error('Missing corpus entry');
  await openCorpusFile(page, item);
  const { runs, cleaned } = await page.evaluate(() =>
    window.ocrHarness.readDegraded(1, { dpi: 150, noise: 0, shadow: 0.6 }));
  expect(cleaned).toBe(true);
  expect(errorRates(item.text, runs.map(({ text }) => text)).cer).toBeLessThanOrEqual(0.02);
});

test('flags a page that is too poor to read', async ({ page }) => {
  const [item] = await readCorpus();
  if (!item) throw new Error('Missing corpus entry');
  // At 40 dpi lowercase letters are about three pixels tall.
  await openCorpusFile(page, item);
  const { page: result } = await page.evaluate(() => window.ocrHarness.read(1, { dpi: 40 }));
  expect(errorRates(item.text, result.runs.map(({ text }) => text)).cer).toBeGreaterThan(0.05);
  expect(result.warnings).toEqual(['low-confidence-ocr']);
});

test('places words on the unrotated crop box for every page rotation', async ({ page }) => {
  await openInHarness(page, await fixture('../fixtures/ocr/rotated-pages.pdf'));
  // Maps an upright position back to the stored page, for /Rotate 0, 90, 180 and 270.
  const toStored: ((x: number, y: number) => [number, number])[] = [
    (x, y) => [x, y], (x, y) => [y, 1 - x], (x, y) => [1 - x, 1 - y], (x, y) => [1 - y, x],
  ];
  const upright = await page.evaluate(() => window.ocrHarness.read(1));
  expect(upright.page.runs.length).toBeGreaterThan(200);
  // The title is centred in the upper part of the upright page.
  expect(joined(upright.page.runs.slice(0, 3))).toBe('The Harbour Ledger');
  expect(upright.page.runs[1]?.bbox[0]).toBeGreaterThan(0.35);
  expect(upright.page.runs[1]?.bbox[2]).toBeLessThan(0.65);
  expect(upright.page.runs[1]?.bbox[1]).toBeGreaterThan(0.1);
  expect(upright.page.runs[1]?.bbox[3]).toBeLessThan(0.14);

  for (const [index, map] of toStored.entries()) {
    const { page: result } = await page.evaluate((number) => window.ocrHarness.read(number), index + 1);
    const same = result.runs.filter((run, position) => run.text === upright.page.runs[position]?.text);
    expect(same.length).toBeGreaterThan(0.95 * upright.page.runs.length);
    for (const run of same) {
      const [x0, y0, x1, y1] = upright.page.runs[result.runs.indexOf(run)]?.bbox ?? [0, 0, 0, 0];
      const a = map(x0, y0);
      const b = map(x1, y1);
      const expected: NormBox = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      run.bbox.forEach((value, side) => expect(Math.abs(value - (expected[side] ?? NaN))).toBeLessThan(0.006));
    }
  }
});

test('uses the manual turn of a sideways scan and keeps stored coordinates', async ({ page }) => {
  await openInHarness(page, await fixture('../apps/web/public/fixtures/rotated-scan.pdf'));
  const { page: result } = await page.evaluate(() => window.ocrHarness.read(1, { quarterTurns: 1 }));
  expect(joined(result.runs)).toBe('THE RIVER IS CALM THE BRIDGE IS CLEAR');
  const [first, second, , , nextLine] = result.runs;
  // On the stored page the text runs downwards and the second line lies to the left.
  expect(second?.bbox[1]).toBeGreaterThan(first?.bbox[3] ?? 1);
  expect(nextLine?.bbox[2]).toBeLessThan(first?.bbox[0] ?? 0);
});

test('keeps digital text and reports the OCR words it replaced', async ({ page }) => {
  await openInHarness(page, await fixture('../fixtures/ocr/rotated-pages.pdf'));
  const scan = await page.evaluate(() => window.ocrHarness.read(1));
  const [the, , ledger] = scan.page.runs;
  if (!the || !ledger) throw new Error('The title was not read.');
  const title: TextRun = {
    text: 'The Harbour Ledger', origin: 'digital', fontSize: the.fontSize,
    bbox: [the.bbox[0], the.bbox[1], ledger.bbox[2], ledger.bbox[3]],
  };
  const { page: merged, report } = await page.evaluate((run) => window.ocrHarness.read(1, { force: true }, [run]), title);
  expect(merged.runs[0]).toEqual(title);
  expect(joined(merged.runs)).toBe(joined(scan.page.runs));
  expect(report.dropped.map(({ run, reason }) => `${run.text} ${reason}`)).toEqual([
    'The duplicate-of-digital', 'Harbour duplicate-of-digital', 'Ledger duplicate-of-digital',
  ]);
  expect(report.digitalLayer).toBe('confirmed');
});

test('shares one worker across a batch and stops only the cancelled page', async ({ page }) => {
  const models: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('eng.traineddata')) models.push(request.url());
  });
  await openInHarness(page, await fixture('../apps/web/public/fixtures/clean-scan.pdf'));
  const text = 'THE RIVER IS CALM THE BRIDGE IS CLEAR';
  // The second page is still waiting, so cancelling it must not restart the worker.
  const waiting = await page.evaluate(() => window.ocrHarness.cancelDuringBatch(0, 1));
  expect(waiting.outcomes).toEqual([text, 'AbortError', text]);
  expect(models).toHaveLength(1);

  const [item] = await readCorpus();
  if (!item) throw new Error('Missing corpus entry');
  await openCorpusFile(page, item);
  const running = await page.evaluate(() => window.ocrHarness.cancelDuringBatch(600, 0));
  expect(running.settledAfter).toBeLessThan(500);
  expect(running.outcomes[0]).toBe('AbortError');
  expect(running.outcomes[1]).toContain('The Harbour Ledger');
  expect(running.outcomes[2]).toBe(running.outcomes[1]);
  expect(models).toHaveLength(2);
});

test('keeps the page and reports a failure when the model is missing', async ({ page }) => {
  await page.route(/eng\.traineddata/, (route) => route.abort());
  await openInHarness(page, await fixture('../apps/web/public/fixtures/clean-scan.pdf'));
  const digital: TextRun = { text: 'Stamp', origin: 'digital', fontSize: 0.02, bbox: [0.1, 0.9, 0.2, 0.92] };
  const failed = await page.evaluate((run) => window.ocrHarness.read(1, {}, [run]), digital);
  expect(failed.page.runs).toEqual([digital]);
  expect(failed.page.warnings).toEqual(['ocr-required', 'ocr-failed']);
  expect(failed.error).not.toBeNull();

  await page.unroute(/eng\.traineddata/);
  const retried = await page.evaluate((run) => window.ocrHarness.read(1, {}, [run]), digital);
  expect(retried.page.warnings).toEqual([]);
  expect(joined(retried.page.runs)).toBe('Stamp THE RIVER IS CALM THE BRIDGE IS CLEAR');
});

test('keeps asking for OCR when a scan yields no words', async ({ page }) => {
  const [item] = await readCorpus();
  if (!item) throw new Error('Missing corpus entry');
  await openCorpusFile(page, item);
  // At 4 dpi the whole page is 22 × 34 pixels.
  const { page: result } = await page.evaluate(() => window.ocrHarness.read(1, { dpi: 4 }));
  expect(result.runs).toEqual([]);
  expect(result.warnings).toEqual(['ocr-required', 'low-confidence-ocr']);
});
