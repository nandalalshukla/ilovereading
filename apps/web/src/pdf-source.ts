import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { maxImagePixels, pdfAssetFolder } from './pdf-assets';

GlobalWorkerOptions.workerSrc = workerUrl;

export const maxPdfBytes = 32 * 1024 * 1024;
/** Larger pictures are decoded once and kept at a reduced size, which bounds what stays in memory. */
const maxBitmapPixels = 16_000_000;
const maxTextUnits = 100_000;
const maxTextRuns = 4_000;

export async function readPdf(file: Blob) {
  if (file.size > maxPdfBytes) throw new Error('This PDF is too large to open here. The limit is 32 MB.');
  const header = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer());
  if (!header.includes('%PDF-')) throw new Error('This file is not a PDF.');
  return new Uint8Array(await file.arrayBuffer());
}

/** Settings that every PDF is opened with, so that a stored book reads the same as an opened one. */
export function pdfOptions() {
  const folder = `/${pdfAssetFolder}/`;
  return {
    enableXfa: false,
    stopAtErrors: true,
    // The names of fonts, which tell headings, formulas, code and ticks apart.
    fontExtraProperties: true,
    // Decoders, character maps and symbol fonts from this site, fetched by the worker when a page needs them.
    useWasm: true,
    useWorkerFetch: true,
    wasmUrl: folder,
    cMapUrl: folder,
    standardFontDataUrl: folder,
    maxImageSize: maxImagePixels,
    canvasMaxAreaInBytes: maxBitmapPixels * 4,
  };
}

export function openPdf(data: Uint8Array) {
  return getDocument({ data, ...pdfOptions() });
}

export function previewDimensions(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid PDF page dimensions.');
  }
  const scale = Math.min(2, 1600 / Math.max(width, height));
  return {
    scale,
    width: Math.max(1, Math.ceil(width * scale)),
    height: Math.max(1, Math.ceil(height * scale)),
  };
}

export async function extractText(page: PDFPageProxy, signal: AbortSignal) {
  const reader = page.streamTextContent().getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let text = '';
  let count = 0;
  const placements: { text: string; x: number; y: number }[] = [];
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) return { text: text.trim(), placements, truncated: false };
      for (const item of value.items) {
        if (!('str' in item)) continue;
        const line = item.str + (item.hasEOL ? '\n' : '');
        count += 1;
        if (count > maxTextRuns || text.length + line.length > maxTextUnits) {
          cancel();
          return { text: text.trim(), placements, truncated: true };
        }
        text += line;
        if (placements.length < 12 && item.str.trim()) {
          placements.push({ text: item.str.slice(0, 120), x: item.transform[4], y: item.transform[5] });
        }
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
