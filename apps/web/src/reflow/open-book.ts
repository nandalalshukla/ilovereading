import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadReflowDocument } from '../document/load-document';
import type { ReflowDocument } from '../document/model';
import { planOcr } from '../ocr/plan-ocr';
import { readPdf } from '../pdf-source';
import { openOwnedPdf } from '../storage/owned-pdf';
import type { OwnedPdf } from '../storage/owned-pdf';
import { bookFacts } from './book-facts';
import type { BookFacts } from './book-facts';
import type { SourcePageSize } from './source-geometry';
import { sourcePageSize } from './source-render';

export type BookSource = { name: string; file: File } | { name: string; url: string };

export type OpenBook = {
  pdf: PDFDocumentProxy;
  document: ReflowDocument;
  facts: BookFacts;
};

/** The file opens, but its text could not be rebuilt. The original pages can still be shown. */
export type PagesOnly = { pdf: PDFDocumentProxy; document: null };

export class BookError extends Error {}

const sampleMissing = 'The sample could not be loaded. Check your connection and try again.';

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
  try {
    const response = await fetch(source.url, { signal });
    if (response.ok) return await response.blob();
  } catch {
    signal.throwIfAborted();
  }
  throw new BookError(sampleMissing);
}

async function rebuild(pdf: PDFDocumentProxy, signal: AbortSignal, onProgress: OnProgress): Promise<OpenBook> {
  const document = await readDocument(pdf, signal, onProgress);
  const pageSizes = new Map<number, SourcePageSize>();
  const picturePages = new Set(document.blocks.flatMap((block) => (
    (block.type === 'region' ? block.sources : block.inlineRegions ?? []).map(({ pageIndex }) => pageIndex)
  )));
  for (const pageIndex of picturePages) {
    signal.throwIfAborted();
    // A page that cannot be measured still gets a placeholder and its original-page action.
    const size = await sourcePageSize(pdf, pageIndex).catch(() => undefined);
    if (size) pageSizes.set(pageIndex, size);
  }
  return { pdf, document, facts: bookFacts(document, pageSizes) };
}

/** The caller owns the book until it aborts the signal, which also stops the PDF worker. */
export async function openBook(source: BookSource, signal: AbortSignal, onProgress: OnProgress): Promise<OpenBook | PagesOnly> {
  let opened: OwnedPdf | undefined;
  const close = () => opened?.close();
  signal.addEventListener('abort', close, { once: true });
  try {
    const blob = await sourceBlob(source, signal);
    const data = await readPdf(blob).catch((error: unknown) => {
      throw new BookError(error instanceof Error ? error.message : 'The file could not be read.');
    });
    signal.throwIfAborted();
    opened = await openOwnedPdf({ data });
    signal.throwIfAborted();
    const pdf = await opened.promise;
    signal.throwIfAborted();
    const book = await rebuild(pdf, signal, onProgress).catch((): PagesOnly => {
      signal.throwIfAborted();
      return { pdf, document: null };
    });
    signal.throwIfAborted();
    return book;
  } catch (error) {
    signal.removeEventListener('abort', close);
    close();
    if (error instanceof BookError || signal.aborted) throw error;
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new BookError('This PDF is password-protected. This app cannot open it yet.', { cause: error });
    }
    if (error instanceof Error && error.name === 'InvalidPDFException') {
      throw new BookError('This PDF is damaged or incomplete, so it could not be opened. Try another copy of the file.', { cause: error });
    }
    throw new BookError('The PDF could not be opened. Try a different file.', { cause: error });
  }
}
