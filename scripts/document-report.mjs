// Shows how well the reader rebuilds your own PDF files, with the same code and text recognition as the app.
// Usage: node scripts/document-report.mjs <folder or PDF ...> [--save <folder>]
// Nothing leaves this computer. Only numbers are printed. --save also writes the rebuilt text as JSON.
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const { values, positionals } = parseArgs({ options: { save: { type: 'string' } }, allowPositionals: true });
if (positionals.length === 0) throw new Error('Usage: node scripts/document-report.mjs <folder or PDF ...> [--save <folder>]');

const files = [];
for (const path of positionals.map((name) => resolve(name))) {
  if ((await stat(path)).isDirectory()) files.push(...(await readdir(path)).filter((name) => /\.pdf$/i.test(name)).sort().map((name) => join(path, name)));
  else files.push(path);
}
if (values.save) await mkdir(values.save, { recursive: true });

/** Runs in the browser, on the page that the development server provides. */
async function readBook(sources) {
  const started = globalThis.performance.now();
  const [{ openOwnedPdf }, { loadReflowDocument }, { recognizeSourcePage }] = await Promise.all(sources.map((source) => import(source)));
  const data = new Uint8Array(await (await globalThis.fetch('/__report.pdf')).arrayBuffer());
  const opened = await openOwnedPdf({ data });
  const pages = [];
  try {
    const document = await loadReflowDocument(await opened.promise, new globalThis.AbortController().signal, undefined, async (page, source, signal) => {
      const read = await recognizeSourcePage(page, source, signal);
      pages.push(read);
      return read;
    });
    return { document, pages, seconds: (globalThis.performance.now() - started) / 1000 };
  } finally {
    opened.close();
  }
}

const wordsIn = (text) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

function summarize({ blocks, coverage }) {
  const isPicture = (block) => block.type === 'region';
  const pagesOf = (block) => block.sources.map(({ pageIndex }) => pageIndex);
  const asText = new Set(blocks.filter((block) => !isPicture(block)).flatMap(pagesOf));
  const asPicture = new Set(blocks.filter((block) => isPicture(block) && block.kind === 'page' && !block.loss).flatMap(pagesOf).filter((page) => !asText.has(page)));
  const inText = blocks.reduce((sum, block) => sum + (isPicture(block) ? 0 : wordsIn(block.text)), 0);
  const inPictures = blocks.reduce((sum, block) => sum + (isPicture(block) ? wordsIn(block.extractedText) : 0), 0);
  const warnings = {};
  for (const page of coverage) for (const warning of page.warnings) warnings[warning] = (warnings[warning] ?? 0) + 1;
  return {
    pages: coverage.length, text: asText.size, pictures: asPicture.size,
    warned: coverage.filter((page) => page.warnings.length > 0).length,
    share: inText + inPictures > 0 ? inPictures / (inText + inPictures) : 0, warnings,
  };
}

let current = '';
const root = fileURLToPath(new URL('../apps/web/', import.meta.url));
const server = await createServer({
  root, configFile: join(root, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  plugins: [{
    name: 'report-files',
    configureServer: ({ middlewares }) => {
      middlewares.use('/__report.pdf', (_, response) => { createReadStream(current).pipe(response); });
      middlewares.use('/__report.html', (_, response) => {
        response.setHeader('content-type', 'text/html');
        response.end('<!doctype html><title>Report</title>');
      });
    },
  }],
});
await server.listen();
const { port } = server.httpServer.address();
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
const sources = ['/src/storage/owned-pdf.ts', '/src/document/load-document.ts', '/src/ocr/recognize-page.ts'];

console.log('| File | Pages | With text | Page pictures | With warnings | Words in pictures | Seconds |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
const details = [];
let failed = 0;
try {
  for (const file of files) {
    current = file;
    const name = basename(file).replaceAll('|', ' ');
    const page = await browser.newPage();
    page.setDefaultTimeout(0);
    try {
      await page.goto(`http://127.0.0.1:${port}/__report.html`);
      const { document, pages, seconds } = await page.evaluate(readBook, sources);
      const { warnings, share, ...counts } = summarize(document);
      console.log(`| ${name} | ${counts.pages} | ${counts.text} | ${counts.pictures} | ${counts.warned} | ${(share * 100).toFixed(0)}% | ${seconds.toFixed(1)} |`);
      const kinds = Object.entries(warnings).sort(([, a], [, b]) => b - a).map(([warning, count]) => `${warning} ${count}`);
      details.push(`${name}: ${kinds.join(', ') || 'no warnings'}`);
      if (values.save) await writeFile(join(values.save, `${basename(file, '.pdf')}.json`), Buffer.from(JSON.stringify({ document, pages })));
    } catch (error) {
      failed += 1;
      console.log(`| ${name} | could not be read: ${String(error instanceof Error ? error.message : error).split('\n')[0]} | | | | | |`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`\nPages for each warning\n${details.map((line) => `- ${line}`).join('\n')}`);
process.exitCode = failed > 0 ? 1 : 0;
