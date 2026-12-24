// Test-only page. The app build never includes it. See fixtures/ocr/README.md.
import type { PDFPageProxy } from 'pdfjs-dist';
import { loadReflowDocument } from '../../document/load-document';
import type { SourcePage, TextRun } from '../../document/model';
import { openPdf } from '../../pdf-source';
import { ocrDpi, readRaster, recognizeSourcePage, recognizeSourcePageWithReport } from '../recognize-page';
import type { RecognizeOptions } from '../recognize-page';

type PageOptions = Pick<RecognizeOptions, 'force' | 'quarterTurns' | 'dpi' | 'maxPixels'>;
/**
 * Rebuilds a page as if scanned at `dpi`, with Gaussian noise in grey levels and a
 * shadow that darkens the left edge by the given fraction, like a book's gutter.
 */
type Degradation = { dpi: number; noise: number; shadow: number };

let document: Awaited<ReturnType<typeof openPdf>['promise']> | undefined;

async function open(base64: string) {
  await document?.loadingTask.destroy();
  document = await openPdf(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))).promise;
  return document.numPages;
}

async function getPage(number: number): Promise<PDFPageProxy> {
  if (!document) throw new Error('Open a PDF first.');
  return document.getPage(number);
}

async function scannedPage(number: number, digital: TextRun[] = []): Promise<SourcePage> {
  const page = await getPage(number);
  const [left = 0, bottom = 0, right = 0, top = 0] = page.view;
  return {
    pageIndex: number - 1,
    width: right - left,
    height: top - bottom,
    runs: digital,
    graphics: [{ kind: 'image', bbox: [0, 0, 1, 1] }],
    warnings: ['ocr-required'],
  };
}

async function read(number: number, options: PageOptions = {}, digital: TextRun[] = []) {
  const source = await scannedPage(number, digital);
  const started = performance.now();
  const result = await recognizeSourcePageWithReport(
    await getPage(number), source, new AbortController().signal, options,
  );
  const { error, ...report } = result.report;
  return { ...result, report, error: error ? String(error) : null, seconds: (performance.now() - started) / 1000 };
}

/** Starts a batch, aborts one page after `delay` ms and reports how each page ended. */
async function cancelDuringBatch(delay: number, cancelled: number) {
  const controllers = [new AbortController(), new AbortController(), new AbortController()];
  const source = await scannedPage(1);
  const page = await getPage(1);
  let settledAfter = 0;
  const jobs = controllers.map(({ signal }) => recognizeSourcePage(page, source, signal));
  const outcomes = Promise.allSettled(jobs);
  await new Promise((resolve) => setTimeout(resolve, delay));
  const aborted = performance.now();
  const settled = jobs[cancelled]?.catch(() => { settledAfter = performance.now() - aborted; });
  controllers[cancelled]?.abort();
  await settled;
  return {
    settledAfter,
    outcomes: (await outcomes).map((outcome) => outcome.status === 'fulfilled'
      ? outcome.value.runs.map(({ text }) => text).join(' ')
      : (outcome.reason as DOMException).name),
  };
}

async function readDegraded(number: number, { dpi, noise, shadow }: Degradation) {
  const page = await getPage(number);
  const small = window.document.createElement('canvas');
  const low = page.getViewport({ scale: dpi / 72 });
  small.width = Math.round(low.width);
  small.height = Math.round(low.height);
  await page.render({ canvas: small, viewport: low }).promise;
  const context = small.getContext('2d');
  if (!context) throw new Error('No canvas context.');
  const image = context.getImageData(0, 0, small.width, small.height);
  let seed = 20261224;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 1) / 4294967297;
  };
  for (let i = 0; i < image.data.length; i += 4) {
    const gaussian = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
    const x = (i / 4) % small.width;
    const light = 1 - shadow * Math.exp(-x / (0.2 * small.width));
    const value = (40 + ((image.data[i] ?? 0) / 255) * 180) * light + gaussian * noise;
    image.data.fill(value, i, i + 3);
  }
  context.putImageData(image, 0, 0);

  const viewport = page.getViewport({ scale: ocrDpi / 72 });
  const canvas = window.document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const target = canvas.getContext('2d');
  if (!target) throw new Error('No canvas context.');
  target.imageSmoothingQuality = 'high';
  target.drawImage(small, 0, 0, canvas.width, canvas.height);
  return readRaster({ canvas, viewport }, new AbortController().signal);
}

/** The whole path of the reader: extraction, OCR where needed, reconstruction. */
function readDocument() {
  if (!document) throw new Error('Open a PDF first.');
  return loadReflowDocument(document, new AbortController().signal, undefined, recognizeSourcePage);
}

const harness = { open, readDocument, read, readDegraded, cancelDuringBatch };

declare global {
  interface Window { ocrHarness: typeof harness }
}

window.ocrHarness = harness;
