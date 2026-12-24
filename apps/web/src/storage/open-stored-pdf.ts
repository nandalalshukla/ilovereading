import { getDocument, PDFDataRangeTransport, PDFWorker } from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
// Loaded for its side effect too: it points PDF.js at the same-origin worker.
import '../pdf-source';
import { StorageError, toStorageError } from './errors';
import type { FileStore } from './file-store';
import { getBook, setPageCount, setProblem } from './journal';
import { stores } from './stores';

type Options = {
  /** The stored file stopped being readable while open. The caller should close it. */
  onReadError?: (error: StorageError) => void;
  onBytesRead?: (bytes: number) => void;
};

export type StoredPdf = {
  fileId: string;
  /** Rejects as cancelled when the file is closed first, and with the storage failure when it cannot be read. */
  promise: Promise<PDFDocumentProxy>;
  close: () => void;
};

/** How long PDF.js may take to clean up before its worker is stopped anyway. */
const closeGraceMs = 1000;
/** Counting reads only the page tree, but a damaged file makes PDF.js search every byte. */
const countLimitMs = 30_000;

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
 * Resolves once the stored file has been found and its size checked.
 */
export async function openStoredPdf(id: string, options: Options = {}): Promise<StoredPdf> {
  const book = await getBook(id);
  if (!book) throw new StorageError('missing');
  const store = stores[book.store];
  const file = await store.stat(book.fileId);
  if (!file) throw new StorageError('missing');
  if (file.size !== book.size) throw new StorageError('damaged');

  // PDF.js asks its worker to stop. One that is busy searching a damaged file does not
  // listen, so the worker is ours to terminate.
  const worker = new PDFWorker();
  try {
    await worker.promise;
  } catch (cause) {
    throw new StorageError('io', { cause });
  }
  let rejectOpening: (reason: StorageError) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => { rejectOpening = reject; });
  const task = getDocument({
    worker,
    range: new StoreTransport(store, book.fileId, book.size, {
      ...options,
      onReadError(error) {
        options.onReadError?.(error);
        // PDF.js would call the file invalid.
        rejectOpening(error);
      },
    }),
    // Without both of these PDF.js goes on to fetch the entire file in the background.
    disableAutoFetch: true,
    disableStream: true,
    // Keep these in step with openPdf in ../pdf-source.
    enableXfa: false,
    useWasm: false,
    stopAtErrors: true,
    maxImageSize: 16_000_000,
  });
  let isClosed = false;
  const promise = Promise.race([task.promise, stopped]);
  promise.catch(() => undefined);
  return {
    fileId: book.fileId,
    promise,
    close() {
      if (isClosed) return;
      isClosed = true;
      rejectOpening(new StorageError('cancelled'));
      const stop = () => {
        globalThis.clearTimeout(timer);
        worker.destroy();
      };
      const timer = globalThis.setTimeout(stop, closeGraceMs);
      task.destroy().then(stop, stop);
    },
  };
}

/** Keeps the reason on the book, so that its row explains it after a reload too. */
export async function recordProblem(id: string, fileId: string, { code }: StorageError) {
  if (code === 'password' || code === 'unreadable-pdf' || code === 'slow') {
    await setProblem(id, fileId, code).catch(() => undefined);
  }
}

export async function countPages(id: string, signal: AbortSignal): Promise<void> {
  let isSlow = false;
  const pdf = await openStoredPdf(id);
  const timer = globalThis.setTimeout(() => {
    isSlow = true;
    pdf.close();
  }, countLimitMs);
  signal.addEventListener('abort', pdf.close, { once: true });
  try {
    if (signal.aborted) throw new StorageError('cancelled');
    const { numPages } = await pdf.promise;
    await setPageCount(id, numPages);
  } catch (cause) {
    const error = isSlow ? new StorageError('slow') : toStorageError(cause, 'unreadable-pdf');
    await recordProblem(id, pdf.fileId, error);
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
    signal.removeEventListener('abort', pdf.close);
    pdf.close();
  }
}
