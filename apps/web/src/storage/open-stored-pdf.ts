import { getDocument, PDFDataRangeTransport } from 'pdfjs-dist';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
// Loaded for its side effect too: it points PDF.js at the same-origin worker.
import '../pdf-source';
import { StorageError, toStorageError } from './errors';
import type { FileStore } from './file-store';
import { getBook, setPageCount } from './journal';
import { stores } from './stores';

type Options = {
  /** The stored file stopped being readable while open. The caller should destroy the task. */
  onReadError?: (error: StorageError) => void;
  onBytesRead?: (bytes: number) => void;
};

class StoreTransport extends PDFDataRangeTransport {
  readonly #store: FileStore;
  readonly #fileId: string;
  readonly #options: Options;
  #closed = false;

  constructor(store: FileStore, fileId: string, size: number, options: Options) {
    super(size, null);
    this.#store = store;
    this.#fileId = fileId;
    this.#options = options;
  }

  override requestDataRange(begin: number, end: number) {
    this.#store.read(this.#fileId, begin, end).then(
      (bytes) => {
        if (this.#closed) return;
        this.#options.onBytesRead?.(bytes.byteLength);
        this.onDataRange(begin, bytes);
      },
      (error: unknown) => {
        if (this.#closed) return;
        // PDF.js has no failure signal for ranges and would wait forever. A chunk that ends
        // off its chunk grid makes it reject the pending operation instead.
        this.onDataRange(begin, new Uint8Array(end - begin === 1 ? 2 : 1));
        this.#options.onReadError?.(toStorageError(error));
      },
    );
  }

  override abort() {
    this.#closed = true;
  }
}

/**
 * Opens a stored book by reading only the byte ranges PDF.js asks for.
 * Resolves to the loading task once the stored file has been found and its size checked.
 */
export async function openStoredPdf(id: string, options: Options = {}): Promise<PDFDocumentLoadingTask> {
  const book = await getBook(id);
  if (!book) throw new StorageError('missing');
  const store = stores[book.store];
  const file = await store.stat(book.fileId);
  if (!file) throw new StorageError('missing');
  if (file.size !== book.size) throw new StorageError('damaged');
  return getDocument({
    range: new StoreTransport(store, book.fileId, book.size, options),
    // Without both of these PDF.js goes on to fetch the entire file in the background.
    disableAutoFetch: true,
    disableStream: true,
    // Keep these in step with openPdf in ../pdf-source.
    enableXfa: false,
    useWasm: false,
    stopAtErrors: true,
    maxImageSize: 16_000_000,
  });
}

export async function countPages(id: string): Promise<number> {
  const task = await openStoredPdf(id);
  try {
    const { numPages } = await task.promise;
    await setPageCount(id, numPages);
    return numPages;
  } catch (error) {
    throw toStorageError(error, 'unreadable-pdf');
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
