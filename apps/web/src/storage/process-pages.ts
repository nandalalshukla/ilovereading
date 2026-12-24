import type { PDFDocumentProxy } from 'pdfjs-dist';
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

async function readPage(document: PDFDocumentProxy, pageIndex: number, signal: AbortSignal): Promise<PageResult> {
  const page = await document.getPage(pageIndex + 1);
  try {
    const { text, truncated } = await extractText(page, signal);
    return { status: 'text', text, truncated };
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
    pdf = await openStoredPdf(bookId, {
      onReadError: (error) => { readError = error; },
      onBytesRead: (bytes) => { bytesRead += bytes; },
    });
    return Promise.race([pdf.promise, paused]);
  }

  try {
    let document = await open();
    const total = document.numPages;
    await setPageCount(bookId, total);
    const book = await getBook(bookId);
    if (!book) throw new StorageError('missing');
    onProgress(book.processedPages, total);
    for (let pageIndex = book.processedPages; pageIndex < total; pageIndex += 1) {
      if (signal.aborted) return;
      if (bytesRead > reopenAfterBytes) document = await open();
      const page = await Promise.race([readPage(document, pageIndex, signal), paused])
        .catch((): PageResult => ({ status: 'failed' }));
      // An unreadable store is not an unreadable page, and a cancelled page is not a result.
      if (readError) throw readError;
      if (signal.aborted) return;
      await checkpointPage(bookId, pageIndex, page);
      onProgress(pageIndex + 1, total);
    }
  } catch (cause) {
    if (signal.aborted) return;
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
