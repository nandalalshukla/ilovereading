import type { PDFDocumentProxy } from 'pdfjs-dist';
import { extractSourcePage } from '../document/extract-page';
import { DamageCheck } from '../document/page-damage';
import { extractText } from '../pdf-source';
import { StorageError, toStorageError } from './errors';
import { checkpointPage, getBook, setPageCount } from './journal';
import type { PageResult } from './journal';
import { ifFree, processingLock } from './locks';
import { openStoredPdf, recordProblem } from './open-stored-pdf';
import type { StoredPdf } from './open-stored-pdf';

type Options = { signal: AbortSignal; onProgress: (done: number, total: number) => void };

/** PDF.js keeps every byte range it has read, so a long job reopens the file to release them. */
const reopenAfterBytes = 64 * 1024 * 1024;

async function readPage(document: PDFDocumentProxy, damage: DamageCheck, pageIndex: number, signal: AbortSignal): Promise<PageResult> {
  const page = await document.getPage(pageIndex + 1);
  try {
    const { text, truncated } = await extractText(page, signal);
    // The check only asks whether the page shows anything. Following its drawing is slow, and text answers that already.
    const shown = text.trim() ? {
      pageIndex, width: 0, height: 0, graphics: [], warnings: [],
      runs: [{ text, bbox: [0, 0, 1, 1] as const, origin: 'digital' as const, fontSize: 0 }],
    } : await extractSourcePage(page, signal);
    return { status: 'text', text, truncated, ...(await damage.isDamaged(shown) ? { damaged: true } : {}) };
  } finally {
    page.cleanup();
  }
}

async function processPages(bookId: string, { signal, onProgress }: Options) {
  let pdf: StoredPdf | undefined;
  let readError: StorageError | undefined;
  let bytesRead = 0;
  // PDF.js can be too busy to notice a cancelled request, so nothing waits for it after a pause.
  const paused = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new StorageError('cancelled')), { once: true });
  });
  paused.catch(() => undefined);

  async function open() {
    pdf?.close();
    bytesRead = 0;
    const opened = await openStoredPdf(bookId, {
      onReadError: (error) => { readError = error; },
      onBytesRead: (bytes) => { bytesRead += bytes; },
    });
    pdf = opened;
    const document = await Promise.race([opened.promise, paused]);
    return { fileId: opened.fileId, document, damage: new DamageCheck(document) };
  }

  try {
    let current = await open();
    const { fileId } = current;
    const total = current.document.numPages;
    await setPageCount(bookId, fileId, total);
    const book = await getBook(bookId);
    if (!book) throw new StorageError('missing');
    onProgress(book.processedPages, total);
    for (let pageIndex = book.processedPages; pageIndex < total; pageIndex += 1) {
      if (signal.aborted) return;
      if (bytesRead > reopenAfterBytes) current = await open();
      const page = await Promise.race([readPage(current.document, current.damage, pageIndex, signal), paused])
        .catch((): PageResult => ({ status: 'failed' }));
      // An unreadable store is not an unreadable page, and a cancelled page is not a result.
      if (readError) throw readError;
      if (signal.aborted) return;
      await checkpointPage(bookId, fileId, pageIndex, page);
      onProgress(pageIndex + 1, total);
    }
  } catch (cause) {
    if (signal.aborted) return;
    const stored = await getBook(bookId).catch(() => undefined);
    // A repair takes the old file away, which looks like a lost one from here.
    if (pdf && stored && stored.fileId !== pdf.fileId) throw new StorageError('replaced', { cause });
    const error = readError ?? toStorageError(cause, 'unreadable-pdf');
    if (pdf) await recordProblem(bookId, pdf.fileId, error);
    throw error;
  } finally {
    pdf?.close();
  }
}

/** Extracts text page by page from the saved checkpoint. Aborting keeps every finished page. */
export async function processBook(bookId: string, options: Options) {
  if (!await ifFree(processingLock(bookId), () => processPages(bookId, options))) throw new StorageError('busy');
}
