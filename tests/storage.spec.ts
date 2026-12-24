import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';
import { build } from 'vite';
import type { HarnessRequest } from '../apps/web/src/storage/testing/harness-worker';

type LargePdf = { path: string; bytes: number; sha256: string };
// The generator is plain JavaScript shared with the measurement script.
const generator: {
  writeLargePdf(path: string, options: { pageCount: number; imageSide: number }): Promise<LargePdf>;
} = await import(new URL('../scripts/large-pdf.mjs', import.meta.url).href);

const small = fileURLToPath(new URL('../apps/web/public/fixtures/single-column.pdf', import.meta.url));
let directory: string;
/** Long enough to be interrupted in the middle of copying. */
let large: LargePdf;
/** Enough pages to be interrupted in the middle of processing. */
let manyPages: LargePdf;
let harness: string;

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'rs-'));
  large = await generator.writeLargePdf(join(directory, 'large.pdf'), { pageCount: 40, imageSide: 1290 });
  manyPages = await generator.writeLargePdf(join(directory, 'many-pages.pdf'), { pageCount: 400, imageSide: 0 });
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      rolldownOptions: {
        input: fileURLToPath(new URL('../apps/web/src/storage/testing/harness-worker.ts', import.meta.url)),
        output: { format: 'iife' },
      },
    },
  });
  const [output] = Array.isArray(bundle) ? bundle : [bundle];
  const chunk = output && 'output' in output ? output.output[0] : undefined;
  if (chunk?.type !== 'chunk') throw new Error('The storage harness did not build.');
  harness = chunk.code;
});

test.afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});

function askHarness(page: Page, request: HarnessRequest) {
  return page.evaluate(async ({ code, request }) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = new Worker(url);
    try {
      return await new Promise<unknown>((resolve, reject) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = ({ message }) => reject(new Error(message));
        worker.postMessage(request);
      });
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  }, { code: harness, request });
}

/** What is really in the private file system, read without any app code. */
function privateFiles(page: Page) {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('reader-files', { create: true });
    const entries = (directory as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values();
    const files: { name: string; size: number }[] = [];
    for await (const handle of entries) files.push({ name: handle.name, size: (await handle.getFile()).size });
    return files;
  });
}

async function changeStoredFile(page: Page, change: 'remove' | 'truncate' | 'flip') {
  await page.evaluate(async (change) => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('reader-files');
    const entries = (directory as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values();
    for await (const handle of entries) {
      if (change === 'remove') {
        await directory.removeEntry(handle.name);
        continue;
      }
      const middle = Math.floor((await handle.getFile()).size / 2);
      const writer = await handle.createWritable({ keepExistingData: true });
      if (change === 'truncate') await writer.truncate(middle);
      else await writer.write({ type: 'write', position: middle, data: new Uint8Array([0]) });
      await writer.close();
    }
  }, change);
}

const chooser = (page: Page) => page.getByLabel('Add a PDF');
const books = (page: Page) => page.getByRole('list', { name: 'Stored files' }).getByRole('listitem');
const announcement = (page: Page, text: string | RegExp) => page.getByRole('status').filter({ hasText: text });
const pageImage = (page: Page, position: string) => page.getByRole('img', { name: `Page ${position}`, exact: true });

async function openStorage(page: Page) {
  await page.goto('/app#storage');
  await expect(chooser(page)).toBeEnabled();
}

async function importFile(page: Page, path: string, name: string) {
  await chooser(page).setInputFiles(path);
  await expect(announcement(page, `Added ${name}.`)).toBeVisible({ timeout: 60_000 });
}

/** Resolves while bytes are still being copied. */
async function startLargeImport(page: Page) {
  await chooser(page).setInputFiles(large.path);
  await page.waitForFunction(() => (
    (document.querySelector<HTMLProgressElement>('progress[aria-label="Copy progress"]')?.value ?? 0) > 1
  ));
}

test.describe.configure({ timeout: 90_000 });

for (const kind of ['opfs', 'indexeddb'] as const) {
  test(`the ${kind} store meets the shared contract`, async ({ page }) => {
    await page.goto('/app');
    const results = await askHarness(page, { type: 'contract', kind });
    expect(results).toMatchObject({ 'hides a staged file until it is committed': 'passed' });
    expect(new Set(Object.values(results as Record<string, string>))).toEqual(new Set(['passed']));
  });
}

test('keeps an imported PDF across a browser restart', async ({ playwright, browserName, baseURL }, testInfo) => {
  const profile = await mkdtemp(join(tmpdir(), 'rp-'));
  const launch = () => playwright[browserName].launchPersistentContext(profile, {
    ...(testInfo.project.use.launchOptions ?? {}),
    ...(baseURL ? { baseURL } : {}),
  });
  try {
    const first = await launch();
    const page = await first.newPage();
    await openStorage(page);
    await importFile(page, large.path, 'large.pdf');
    await expect(books(page)).toContainText('40 pages');
    expect(await privateFiles(page)).toEqual([
      { name: expect.stringMatching(/^[0-9a-f-]{36}$/), size: large.bytes },
    ]);
    await first.close();

    const second = await launch();
    const reopened = await second.newPage();
    await openStorage(reopened);
    await expect(books(reopened)).toContainText('large.pdf');
    await reopened.getByRole('button', { name: 'Open' }).click();
    await expect(pageImage(reopened, '1 of 40')).toBeVisible({ timeout: 20_000 });
    await reopened.getByRole('spinbutton', { name: 'Page' }).fill('37');
    await reopened.getByRole('button', { name: 'Go' }).click();
    await expect(pageImage(reopened, '37 of 40')).toBeVisible({ timeout: 20_000 });
    await second.close();
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  }
});

test('works on the IndexedDB fallback when private files are unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(StorageManager.prototype, 'getDirectory', {
      value: () => Promise.reject(new DOMException('Blocked', 'SecurityError')),
    });
  });
  await openStorage(page);
  await importFile(page, small, 'single-column.pdf');
  await page.reload();
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(pageImage(page, '1 of 2')).toBeVisible();
  expect(await page.evaluate(async () => {
    const open = indexedDB.open('reader-file-chunks');
    await new Promise((resolve) => { open.onsuccess = resolve; });
    const transaction = open.result.transaction('files');
    const count = transaction.objectStore('files').count();
    await new Promise((resolve) => { transaction.oncomplete = resolve; });
    open.result.close();
    return count.result;
  })).toBe(1);
});

test('removes the partial copy after a tab is closed in the middle of copying', async ({ page, context }) => {
  await openStorage(page);
  await startLargeImport(page);
  await page.close();

  const reopened = await context.newPage();
  await reopened.goto('/app');
  expect(await privateFiles(reopened)).toEqual([
    { name: expect.stringMatching(/\.staged$/), size: expect.any(Number) },
  ]);

  await openStorage(reopened);
  await expect(announcement(reopened, 'Adding large.pdf was interrupted')).toBeVisible();
  await expect(reopened.getByText('No files are stored yet.')).toBeVisible();
  expect(await privateFiles(reopened)).toEqual([]);

  await importFile(reopened, large.path, 'large.pdf');
  await expect(books(reopened)).toHaveCount(1);
});

test('leaves a copy alone while another tab is still making it', async ({ page, context }) => {
  await openStorage(page);
  const other = await context.newPage();
  await other.goto('/app');
  await startLargeImport(page);
  await openStorage(other);
  await expect(announcement(other, 'interrupted')).toHaveCount(0);
  await expect(announcement(page, 'Added large.pdf.')).toBeVisible({ timeout: 60_000 });
  await expect(books(other)).toContainText('large.pdf');
});

for (const at of ['verified', 'file-published'] as const) {
  test(`finishes an import that stopped at its last step, ${at}`, async ({ page }) => {
    await page.goto('/app');
    const bytes = new Uint8Array(await readFile(small));
    expect(await askHarness(page, { type: 'crash', at, name: 'late.pdf', bytes })).toBeUndefined();
    await openStorage(page);
    await expect(announcement(page, 'Adding late.pdf was interrupted at the last step.')).toBeVisible();
    await page.getByRole('button', { name: 'Open' }).click();
    await expect(pageImage(page, '1 of 2')).toBeVisible();
  });
}

test('removes a file that has no journal entry', async ({ page }) => {
  await page.goto('/app');
  const bytes = new Uint8Array(await readFile(small));
  await askHarness(page, { type: 'crash', at: 'no-journal', name: 'orphan.pdf', bytes });
  expect(await privateFiles(page)).toHaveLength(1);
  await openStorage(page);
  expect(await privateFiles(page)).toEqual([]);
});

test('cancels a copy without leaving anything behind', async ({ page }) => {
  await openStorage(page);
  await startLargeImport(page);
  await page.getByRole('button', { name: 'Cancel import' }).click();
  await expect(announcement(page, 'Cancelled. large.pdf was not added.')).toBeVisible();
  await expect(books(page)).toHaveCount(0);
  expect(await privateFiles(page)).toEqual([]);
});

test('recognizes an exact duplicate under another name', async ({ page }) => {
  await openStorage(page);
  await importFile(page, small, 'single-column.pdf');
  await chooser(page).setInputFiles({
    name: 'renamed.pdf', mimeType: 'application/pdf', buffer: await readFile(small),
  });
  await expect(announcement(page, 'already stored as single-column.pdf')).toBeVisible();
  await expect(books(page)).toHaveCount(1);
  expect(await privateFiles(page)).toHaveLength(1);
});

test('keeps one book when two tabs import the same PDF at once', async ({ page, context }) => {
  const other = await context.newPage();
  await Promise.all([openStorage(page), openStorage(other)]);
  await Promise.all([page, other].map((tab) => chooser(tab).setInputFiles(large.path)));
  const outcome = /^Added large\.pdf\.$|already stored as large\.pdf/;
  await expect(announcement(page, outcome)).toBeVisible({ timeout: 60_000 });
  await expect(announcement(other, outcome)).toBeVisible({ timeout: 60_000 });
  await expect(books(page)).toHaveCount(1);
  await expect(books(other)).toHaveCount(1);
  expect(await privateFiles(page)).toEqual([
    { name: expect.stringMatching(/^[0-9a-f-]{36}$/), size: large.bytes },
  ]);
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(announcement(page, 'matches the original')).toBeVisible({ timeout: 30_000 });
});

for (const { change, notice } of [
  { change: 'remove', notice: 'The stored copy is gone.' },
  { change: 'truncate', notice: 'The stored copy is damaged.' },
] as const) {
  test(`reports and repairs a stored file after ${change}`, async ({ page }) => {
    await openStorage(page);
    await importFile(page, small, 'single-column.pdf');
    await changeStoredFile(page, change);
    await page.reload();
    await expect(books(page)).toContainText(notice);
    await expect(page.getByRole('button', { name: 'Open' })).toHaveCount(0);

    await chooser(page).setInputFiles(small);
    await expect(announcement(page, 'Repaired the stored copy of single-column.pdf.')).toBeVisible();
    await page.getByRole('button', { name: 'Open' }).click();
    await expect(pageImage(page, '1 of 2')).toBeVisible();
    expect(await privateFiles(page)).toHaveLength(1);
  });
}

test('finds changed bytes with a full check', async ({ page }) => {
  await openStorage(page);
  await importFile(page, small, 'single-column.pdf');
  await changeStoredFile(page, 'flip');
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByRole('alert')).toContainText('is damaged');
  await page.reload();
  await expect(books(page)).toContainText('The stored copy is damaged.');
});

test('explains a file that disappears while it is open', async ({ page }) => {
  await openStorage(page);
  await importFile(page, large.path, 'large.pdf');
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(pageImage(page, '1 of 40')).toBeVisible();
  await changeStoredFile(page, 'remove');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('alert')).toContainText('The stored copy of this file is gone.');
});

function savedPages(page: Page) {
  return page.evaluate(async () => {
    const open = indexedDB.open('reader-library');
    await new Promise((resolve) => { open.onsuccess = resolve; });
    const transaction = open.result.transaction(['books', 'pages']);
    const books = transaction.objectStore('books').getAll();
    const pages = transaction.objectStore('pages').getAll();
    await new Promise((resolve) => { transaction.oncomplete = resolve; });
    open.result.close();
    return {
      processedPages: Number(books.result[0]?.processedPages),
      texts: pages.result.map((saved): string => saved.text),
    };
  });
}

test('resumes text extraction at the next page after a reload', async ({ page }) => {
  await openStorage(page);
  await importFile(page, manyPages.path, 'many-pages.pdf');
  await page.getByRole('button', { name: 'Extract text' }).click();
  await expect.poll(async () => (await savedPages(page)).processedPages).toBeGreaterThan(12);
  await page.reload();

  const resume = page.getByRole('button', { name: 'Resume extraction' });
  await expect(resume).toBeVisible();
  const before = await savedPages(page);
  expect(before.processedPages).toBeLessThan(400);
  expect(before.texts).toHaveLength(before.processedPages);
  expect(before.texts[11]).toContain('Page 12 of 400');
  // Processing a saved page again would overwrite this marker.
  await page.evaluate(async () => {
    const open = indexedDB.open('reader-library');
    await new Promise((resolve) => { open.onsuccess = resolve; });
    const transaction = open.result.transaction('pages', 'readwrite');
    const request = transaction.objectStore('pages').openCursor();
    request.onsuccess = () => {
      request.result?.update({ ...request.result.value, text: 'saved before reload' });
      request.result?.continue();
    };
    await new Promise((resolve) => { transaction.oncomplete = resolve; });
    open.result.close();
  });

  await resume.click();
  await expect(books(page)).toContainText('Text saved for all 400 pages.', { timeout: 60_000 });
  const { texts } = await savedPages(page);
  expect(texts).toHaveLength(400);
  expect(texts.filter((text) => text === 'saved before reload')).toHaveLength(before.processedPages);
  expect(texts[399]).toContain('Page 400 of 400');
});

test('pauses extraction and refuses to run it in two tabs', async ({ page, context }) => {
  await openStorage(page);
  await importFile(page, manyPages.path, 'many-pages.pdf');
  const other = await context.newPage();
  await openStorage(other);
  await page.getByRole('button', { name: 'Extract text' }).click();
  await expect(books(page)).toContainText(/Text saved for [1-9]\d* of 400 pages/);
  await other.getByRole('button', { name: 'Extract text' }).click();
  await expect(other.getByRole('alert')).toHaveText('Another tab is already working on this file.');
  await page.getByRole('button', { name: 'Pause extraction' }).click();
  await expect(page.getByRole('button', { name: 'Resume extraction' })).toBeVisible();
});

test('deletes a stored file only after confirmation', async ({ page }) => {
  await openStorage(page);
  await importFile(page, small, 'single-column.pdf');
  await page.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete this stored file?' });
  await dialog.getByRole('button', { name: 'Keep file' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(books(page)).toHaveCount(1);

  await page.getByRole('button', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Delete file' }).click();
  await expect(announcement(page, 'Deleted single-column.pdf.')).toBeVisible();
  expect(await privateFiles(page)).toEqual([]);
  await page.reload();
  await expect(page.getByText('No files are stored yet.')).toBeVisible();
});

test('rejects files that are empty or not PDFs before copying', async ({ page }) => {
  await openStorage(page);
  await chooser(page).setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('Text.') });
  await expect(page.getByRole('alert')).toHaveText('This file is not a PDF.');
  await chooser(page).setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
  await expect(page.getByRole('alert')).toHaveText('This file is empty.');
  expect(await privateFiles(page)).toEqual([]);
});

function limitQuota(session: CDPSession, page: Page, quotaSize: number) {
  return session.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize });
}

test('refuses a file larger than the space left', async ({ page, context }) => {
  await openStorage(page);
  await limitQuota(await context.newCDPSession(page), page, 50_000_000);
  await chooser(page).setInputFiles(large.path);
  await expect(page.getByRole('alert')).toContainText('not enough browser storage');
  expect(await privateFiles(page)).toEqual([]);
});

test('cleans up when storage runs out in the middle of copying', async ({ page, context }) => {
  await openStorage(page);
  const session = await context.newCDPSession(page);
  await startLargeImport(page);
  await limitQuota(session, page, 20_000_000);
  await expect(page.getByRole('alert')).toContainText('not enough browser storage', { timeout: 30_000 });
  await expect(books(page)).toHaveCount(0);
  expect(await privateFiles(page)).toEqual([]);
});

for (const { scripts, works } of [
  { scripts: "'self' 'wasm-unsafe-eval'", works: true },
  { scripts: "'self'", works: false },
]) {
  test(`an import ${works ? 'works' : 'fails'} with script-src ${scripts}`, async ({ page }) => {
    const policy = [
      "default-src 'none'", `script-src ${scripts}`, "worker-src 'self'", "style-src 'self'",
      "img-src 'self' blob: data:", "font-src 'self' data:", "connect-src 'self'",
    ].join('; ');
    await page.route('**/*', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
    });
    await openStorage(page);
    await chooser(page).setInputFiles(small);
    if (works) {
      await expect(announcement(page, 'Added single-column.pdf.')).toBeVisible();
      await page.getByRole('button', { name: 'Open' }).click();
      await expect(pageImage(page, '1 of 2')).toBeVisible();
    } else {
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(books(page)).toHaveCount(0);
    }
  });
}

test('fits a 360 px screen with a long file name', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openStorage(page);
  await chooser(page).setInputFiles({
    name: `${'averylongfilename'.repeat(8)}.pdf`, mimeType: 'application/pdf', buffer: await readFile(small),
  });
  await expect(books(page)).toContainText('2 pages');
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(pageImage(page, '1 of 2')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
