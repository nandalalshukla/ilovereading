import { AnnotationMode } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import { lowOcrConfidence } from '../document/model';
import type { NormBox, PageWarning, SourcePage, TextRun } from '../document/model';
import { recognizeEnglish } from '../english-ocr';
import { toCanonicalBox, toCanonicalRuns, toRasterBox } from './canonical-words';
import { findUnreadInk, wordsThatExplainInk } from './find-ink';
import { meanConfidence, mergeRuns } from './merge-runs';
import type { DigitalLayer, DroppedRun } from './merge-runs';
import { planOcr } from './plan-ocr';
import type { OcrPlan } from './plan-ocr';
import type { GrayRaster } from './prepare-raster';
import { estimateNoise, estimateUnevenness, flattenRaster, smoothRaster, toGray, toImageData } from './prepare-raster';
import { countReadable, isGarbled } from './text-quality';

// Measured in docs/agents/ocr-quality.md, proposed in ADR 0006.
export const ocrDpi = 200;
/** Letter and A4 pages fit at 200 dpi. Larger pages are read at a lower resolution. */
const maxPagePixels = 4_000_000;
/** Grey levels of pixel noise, and of paper brightness difference, from which a raster is cleaned. */
const noisyRaster = 4;
const unevenRaster = 20;
/** Enough to see that something is drawn, for scans whose words are already known. */
const inkDpi = 100;

export type RecognizeOptions = {
  /** Read the whole page even when its digital text looks usable. */
  force?: boolean;
  onProgress?: (fraction: number) => void;
  /** Counterclockwise quarter turns the reader applied so the page reads upright. */
  quarterTurns?: number;
  /** Render resolution, lowered when the raster would exceed `maxPixels`. */
  dpi?: number;
  maxPixels?: number;
};

export type OcrReport = {
  plan: OcrPlan;
  /** What the merge left out, with reasons. */
  dropped: DroppedRun[];
  digitalLayer: DigitalLayer | null;
  /** Whether the words come from a raster with grain and uneven paper removed. */
  cleaned: boolean;
  /** Mean word confidence, 0–100, or null when no words were read. */
  confidence: number | null;
  error: unknown;
};

/** Renders the part of the page to read. The viewport records the scale, rotation and crop used. */
async function renderArea(
  page: PDFPageProxy, area: NormBox, quarterTurns: number, dpi: number, maxPixels: number, signal: AbortSignal,
) {
  const rotation = (((page.rotate - quarterTurns * 90) % 360) + 360) % 360;
  const boundsAt = (scale: number) => {
    const viewport = page.getViewport({ scale, rotation });
    const { x0, y0, x1, y1 } = toRasterBox(area, viewport);
    const x = Math.floor(x0);
    const y = Math.floor(y0);
    return { x, y, width: Math.max(1, Math.ceil(x1) - x), height: Math.max(1, Math.ceil(y1) - y) };
  };
  let scale = dpi / 72;
  let bounds = boundsAt(scale);
  if (bounds.width * bounds.height > maxPixels) {
    // The margin absorbs rounding each side up to a whole pixel.
    scale *= Math.sqrt(maxPixels / (bounds.width * bounds.height)) * 0.999;
    bounds = boundsAt(scale);
  }
  const viewport = page.getViewport({ scale, rotation, offsetX: -bounds.x, offsetY: -bounds.y });
  const canvas = document.createElement('canvas');
  canvas.width = bounds.width;
  canvas.height = bounds.height;
  const render = page.render({ canvas, viewport, annotationMode: AnnotationMode.ENABLE });
  const cancel = () => render.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await render.promise;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  return { canvas, viewport };
}

type Raster = Awaited<ReturnType<typeof renderArea>>;

/** Levels out grain and shadows where the raster needs it. */
function prepareRaster({ canvas, viewport }: Raster) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not read the rendered page.');
  const gray = toGray(context.getImageData(0, 0, canvas.width, canvas.height));
  const noise = estimateNoise(gray);
  const noisy = noise >= noisyRaster;
  const cleaned = noisy || estimateUnevenness(gray) >= unevenRaster;
  // A fifth of an inch spans at least one line of body text.
  const radius = Math.round(viewport.scale * 72 / 5);
  return { context, gray, noise, clean: cleaned ? flattenRaster(noisy ? smoothRaster(gray) : gray, radius) : null };
}

function findInk(
  { gray, noise }: { gray: GrayRaster; noise: number }, { viewport }: Raster, known: readonly TextRun[], images: readonly NormBox[],
): NormBox[] | undefined {
  const [left = 0, bottom = 0, right = 1, top = 1] = viewport.viewBox as number[];
  const pageShape = (right - left) / (top - bottom);
  const words = wordsThatExplainInk(known.filter(({ text }) => countReadable(text) > 0), pageShape).map(({ bbox }) => toRasterBox(bbox, viewport));
  const scans = images.map((image) => toRasterBox(image, viewport));
  return findUnreadInk(gray, { words, scans, dpi: viewport.scale * 72, noise })?.map((box) => toCanonicalBox(box, viewport));
}

const imagesOf = ({ graphics }: SourcePage) => graphics.filter(({ kind }) => kind === 'image').map(({ bbox }) => bbox);

/** Browsers can hold a detached canvas's pixels until garbage collection. */
function release({ canvas }: Raster) {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Looks for drawings on a scan that came with its own text layer and needs no OCR.
 * Without an answer, reconstruction shows every large gap in the text.
 */
async function inspectScan(page: PDFPageProxy, sourcePage: SourcePage, signal: AbortSignal): Promise<SourcePage> {
  try {
    const raster = await renderArea(page, [0, 0, 1, 1], 0, inkDpi, maxPagePixels, signal);
    try {
      const unreadInk = findInk(prepareRaster(raster), raster, sourcePage.runs, imagesOf(sourcePage));
      return unreadInk ? { ...sourcePage, unreadInk } : sourcePage;
    } finally {
      release(raster);
    }
  } catch {
    signal.throwIfAborted();
    return sourcePage;
  }
}

/**
 * Reads a rendered area. Tesseract skips text on grainy or shadowed paper and still reports
 * high confidence for the rest, so the raster is measured and cleaned before reading.
 */
export async function readRaster(
  raster: Raster,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
  known: { digital: readonly TextRun[]; images: readonly NormBox[] } = { digital: [], images: [] },
) {
  const { context, clean, ...original } = prepareRaster(raster);
  if (clean) context.putImageData(toImageData(clean), 0, 0);
  const { words } = await recognizeEnglish(raster.canvas, signal, onProgress);
  const runs = toCanonicalRuns(words, raster.viewport);
  return { runs, cleaned: clean !== null, unreadInk: findInk(original, raster, [...known.digital, ...runs], known.images) };
}

/**
 * Same as `recognizeSourcePage`, and also reports the decision, dropped runs and any error.
 * Rejects only when `signal` aborts.
 */
export async function recognizeSourcePageWithReport(
  page: PDFPageProxy,
  sourcePage: SourcePage,
  signal: AbortSignal,
  { force = false, onProgress, quarterTurns = 0, dpi = ocrDpi, maxPixels = maxPagePixels }: RecognizeOptions = {},
): Promise<{ page: SourcePage; report: OcrReport }> {
  signal.throwIfAborted();
  const plan = planOcr(sourcePage, force);
  const report: OcrReport = { plan, dropped: [], digitalLayer: null, cleaned: false, confidence: null, error: null };
  if (!plan.recognize) {
    const isScan = sourcePage.graphics.some(({ hiddenText }) => hiddenText);
    return { page: isScan ? await inspectScan(page, sourcePage, signal) : sourcePage, report };
  }

  // A repeated run replaces earlier OCR instead of adding to it.
  const digital = sourcePage.runs.filter(({ origin }) => origin === 'digital');
  const warnings = new Set<PageWarning>(sourcePage.warnings);
  warnings.delete('ocr-failed');
  try {
    const raster = await renderArea(page, plan.area, quarterTurns, dpi, maxPixels, signal);
    const { runs: ocr, cleaned, unreadInk } = await readRaster(raster, signal, onProgress, { digital, images: imagesOf(sourcePage) })
      .finally(() => release(raster));
    const { runs, dropped, digitalLayer } = mergeRuns(digital, ocr, lowOcrConfidence);
    const added = runs.filter(({ origin }) => origin === 'ocr');
    const confidence = meanConfidence(added);

    // A scan that yields no words still has unread content, so it keeps `ocr-required`.
    const pageStaysUnread = plan.reason === 'no-usable-text' && confidence === null;
    if (!pageStaysUnread) warnings.delete('ocr-required');
    warnings.delete('low-confidence-ocr');
    if (pageStaysUnread || (confidence !== null && confidence < lowOcrConfidence)) {
      warnings.add('low-confidence-ocr');
    }
    const garbledRemains = runs.some(({ text, origin }) => origin === 'digital' && isGarbled(text));
    if (garbledRemains) warnings.add('possible-garbled-text');
    else if (digitalLayer !== 'unchecked') warnings.delete('possible-garbled-text');
    return {
      page: { ...sourcePage, runs, ...(unreadInk ? { unreadInk } : {}), warnings: [...warnings] },
      report: { ...report, dropped, digitalLayer, cleaned, confidence: meanConfidence(ocr) },
    };
  } catch (error) {
    signal.throwIfAborted();
    warnings.add('ocr-failed');
    return { page: { ...sourcePage, warnings: [...warnings] }, report: { ...report, error } };
  }
}

/**
 * Reads the text a page only shows as pixels and merges it with its digital text.
 * Returns the page unchanged when it needs no OCR, and keeps its text with an
 * `ocr-failed` warning when recognition fails. Rejects only when `signal` aborts.
 */
export async function recognizeSourcePage(
  page: PDFPageProxy,
  sourcePage: SourcePage,
  signal: AbortSignal,
  options?: RecognizeOptions,
): Promise<SourcePage> {
  return (await recognizeSourcePageWithReport(page, sourcePage, signal, options)).page;
}
