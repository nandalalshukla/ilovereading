import { AnnotationMode } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import { lowOcrConfidence } from '../document/model';
import type { NormBox, PageWarning, SourcePage } from '../document/model';
import { recognizeEnglish } from '../english-ocr';
import { toCanonicalRuns, toRasterBox } from './canonical-words';
import { meanConfidence, mergeRuns } from './merge-runs';
import type { DigitalLayer, DroppedRun } from './merge-runs';
import { planOcr } from './plan-ocr';
import type { OcrPlan } from './plan-ocr';
import { estimateNoise, estimateUnevenness, flattenRaster, smoothRaster, toGray, toImageData } from './prepare-raster';
import { isGarbled } from './text-quality';

// Measured in docs/agents/ocr-quality.md, proposed in ADR 0006.
export const ocrDpi = 200;
/** Letter and A4 pages fit at 200 dpi. Larger pages are read at a lower resolution. */
const maxPagePixels = 4_000_000;
/** Grey levels of pixel noise, and of paper brightness difference, from which a raster is cleaned. */
const noisyRaster = 4;
const unevenRaster = 20;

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
  const render = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
  const cancel = () => render.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await render.promise;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  return { canvas, viewport };
}

/**
 * Reads a rendered area. Tesseract skips text on grainy or shadowed paper and still reports
 * high confidence for the rest, so the raster is measured and cleaned before reading.
 */
export async function readRaster(
  { canvas, viewport }: Awaited<ReturnType<typeof renderArea>>,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not read the rendered page.');
  const gray = toGray(context.getImageData(0, 0, canvas.width, canvas.height));
  const noisy = estimateNoise(gray) >= noisyRaster;
  const cleaned = noisy || estimateUnevenness(gray) >= unevenRaster;
  if (cleaned) {
    // A fifth of an inch spans at least one line of body text.
    const radius = Math.round(viewport.scale * 72 / 5);
    context.putImageData(toImageData(flattenRaster(noisy ? smoothRaster(gray) : gray, radius)), 0, 0);
  }
  const { words } = await recognizeEnglish(canvas, signal, onProgress);
  return { runs: toCanonicalRuns(words, viewport), cleaned };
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
  if (!plan.recognize) return { page: sourcePage, report };

  // A repeated run replaces earlier OCR instead of adding to it.
  const digital = sourcePage.runs.filter(({ origin }) => origin === 'digital');
  const warnings = new Set<PageWarning>(sourcePage.warnings);
  warnings.delete('ocr-failed');
  try {
    const raster = await renderArea(page, plan.area, quarterTurns, dpi, maxPixels, signal);
    const { runs: ocr, cleaned } = await readRaster(raster, signal, onProgress).finally(() => {
      // Browsers can hold a detached canvas's pixels until garbage collection.
      raster.canvas.width = 0;
      raster.canvas.height = 0;
    });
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
      page: { ...sourcePage, runs, warnings: [...warnings] },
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
