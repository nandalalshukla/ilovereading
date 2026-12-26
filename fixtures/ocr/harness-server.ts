import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { build, preview } from 'vite';

export type CorpusCase = { name: string; file: string; description: string; text: string };

const corpus = new URL('./', import.meta.url);

export async function readCorpus(): Promise<CorpusCase[]> {
  return JSON.parse(await readFile(new URL('ground-truth.json', corpus), 'utf8')) as CorpusCase[];
}

/** Builds the harness page with the production bundler and serves it on a free local port. */
export async function serveHarness(outDir: string) {
  const root = fileURLToPath(new URL('../../apps/web/src/ocr/quality/', import.meta.url));
  const shared = { configFile: false, root, publicDir: false, logLevel: 'error' } as const;
  const input = fileURLToPath(new URL('../../apps/web/src/ocr/quality/harness.html', import.meta.url));
  await build({
    ...shared,
    build: {
      outDir,
      emptyOutDir: true,
      rolldownOptions: {
        input,
        // Same reason as the app build: a .gz name would be served as a transport encoding.
        output: { assetFileNames: (asset) => asset.names.some((name) => name.endsWith('.gz'))
          ? 'assets/[name]-[hash].bin'
          : 'assets/[name]-[hash][extname]' },
      },
    },
  });
  const server = await preview({ ...shared, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') throw new Error('The harness server has no port.');
  return {
    url: `http://127.0.0.1:${address.port}/harness.html`,
    close: () => new Promise<void>((resolve) => { server.httpServer.close(() => resolve()); }),
  };
}

export async function openInHarness(page: Page, pdf: Buffer) {
  await page.waitForFunction(() => 'ocrHarness' in window);
  return page.evaluate((data) => window.ocrHarness.open(data), pdf.toString('base64'));
}

export function openCorpusFile(page: Page, { file }: CorpusCase) {
  return readFile(new URL(file, corpus)).then((pdf) => openInHarness(page, pdf));
}
