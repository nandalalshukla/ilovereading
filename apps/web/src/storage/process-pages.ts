import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { extractText } from '../pdf-source';
import { StorageError, toStorageError } from './errors';
import { checkpointPage, getBook, setPageCount } from './journal';
import type { PageResult } from './journal';
import { ifFree, processingLock } from './locks';
import { openStoredPdf } from './open-stored-pdf';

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
  let task: PDFDocumentLoadingTask | undefined;
  let readError: StorageError | undefined;
  let bytesRead = 0;

  async function open() {
    await task?.destroy();
    bytesRead = 0;
    task = await openStoredPdf(bookId, {
      onReadError: (error) => { readError = error; },
      onBytesRead: (bytes) => { bytesRead += bytes; },
    });
    return task.promise;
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
      const page = await readPage(document, pageIndex, signal).catch((): PageResult => ({ status: 'failed' }));
      // An unreadable store is not an unreadable page, and a cancelled page is not a result.
      if (readError) throw readError;
      if (signal.aborted) return;
      await checkpointPage(bookId, pageIndex, page);
      onProgress(pageIndex + 1, total);
    }
  } catch (error) {
    throw readError ?? toStorageError(error, 'unreadable-pdf');
  } finally {
    await task?.destroy().catch(() => undefined);
  }
}

/** Extracts text page by page from the saved checkpoint. Aborting keeps every finished page. */
export async function processBook(bookId: string, options: Options) {
  if (!await ifFree(processingLock(bookId), () => processPages(bookId, options))) throw new StorageError('busy');
}
