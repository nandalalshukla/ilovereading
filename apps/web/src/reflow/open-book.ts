import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { loadReflowDocument } from '../document/load-document';
import type { ReflowDocument } from '../document/model';
import { planOcr } from '../ocr/plan-ocr';
import { openPdf, readPdf } from '../pdf-source';
import type { SourcePageSize } from './source-geometry';
import { sourcePageSize } from './source-render';

export type BookSource = { name: string; file: File } | { name: string; url: string };

export type OpenBook = {
  pdf: PDFDocumentProxy;
  document: ReflowDocument;
  /** Displayed sizes of the pages that have picture regions. */
  pageSizes: ReadonlyMap<number, SourcePageSize>;
};

export class BookError extends Error {}

export type OpeningProgress = {
  /** Finished pages. */
  done: number;
  total: number;
  /** What happens to the next page. A scan takes seconds, so the reader is told why. */
  step: 'reading' | 'scan' | 'picture';
};

type OnProgress = (progress: OpeningProgress) => void;

/** The only place the reader gets its text from. OCR decides per page whether it is needed. */
async function readDocument(pdf: PDFDocumentProxy, signal: AbortSignal, onProgress: OnProgress): Promise<ReflowDocument> {
  const total = pdf.numPages;
  let done = 0;
  onProgress({ done, total, step: 'reading' });
  const { recognizeSourcePage } = await import('../ocr/recognize-page');
  return loadReflowDocument(pdf, signal, (finished) => {
    done = finished;
    onProgress({ done, total, step: 'reading' });
  }, (page, sourcePage, pageSignal) => {
    const plan = planOcr(sourcePage);
    if (plan.recognize) onProgress({ done, total, step: plan.reason === 'unread-image' ? 'picture' : 'scan' });
    return recognizeSourcePage(page, sourcePage, pageSignal);
  });
}

async function sourceBlob(source: BookSource, signal: AbortSignal): Promise<Blob> {
  if ('file' in source) return source.file;
  const response = await fetch(source.url, { signal });
  if (!response.ok) throw new BookError('The sample could not be loaded. Check your connection and try again.');
  return response.blob();
}

/** The caller owns the book until it aborts the signal, which also stops the PDF worker. */
export async function openBook(source: BookSource, signal: AbortSignal, onProgress: OnProgress): Promise<OpenBook> {
  let task: PDFDocumentLoadingTask | undefined;
  const destroy = () => {
    void task?.destroy().catch(() => undefined);
    task = undefined;
  };
  signal.addEventListener('abort', destroy, { once: true });
  try {
    const blob = await sourceBlob(source, signal);
    const data = await readPdf(blob).catch((error: unknown) => {
      throw new BookError(error instanceof Error ? error.message : 'The file could not be read.');
    });
    signal.throwIfAborted();
    task = openPdf(data);
    const pdf = await task.promise;
    signal.throwIfAborted();
    const document = await readDocument(pdf, signal, onProgress);
    const pageSizes = new Map<number, SourcePageSize>();
    for (const block of document.blocks) {
      const pageIndex = block.type === 'region' ? block.sources[0]?.pageIndex : undefined;
      if (pageIndex === undefined || pageSizes.has(pageIndex)) continue;
      signal.throwIfAborted();
      // A page that cannot be measured still gets a placeholder and its original-page action.
      const size = await sourcePageSize(pdf, pageIndex).catch(() => undefined);
      if (size) pageSizes.set(pageIndex, size);
    }
    signal.throwIfAborted();
    return { pdf, document, pageSizes };
  } catch (error) {
    signal.removeEventListener('abort', destroy);
    destroy();
    if (error instanceof BookError || signal.aborted) throw error;
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new BookError('This PDF is password-protected. The lab cannot open it yet.', { cause: error });
    }
    throw new BookError('The PDF could not be opened. Try a different file.', { cause: error });
  }
}
