import { StorageError } from './errors';
import type { StoreKind } from './file-store';
import { committed, lazyDatabase, result } from './idb';

/** Why PDF.js could not open or count a stored file. The file itself matches its import. */
export type BookProblem = 'password' | 'unreadable-pdf' | 'slow';

/** A committed import. Books only ever appear here in one transaction with the end of their import. */
export type StoredBook = {
  id: string;
  fileId: string;
  store: StoreKind;
  name: string;
  size: number;
  sha256: string;
  addedAt: number;
  pageCount: number | null;
  /** Pages [0, processedPages) have a saved result. Processing resumes at this index. */
  processedPages: number;
  failedPages: number;
  /** Pages whose text was saved although part of the page cannot be decoded. Absent in older records. */
  damagedPages?: number;
  /** Set when a full check found bytes that differ from the import. */
  damaged: boolean;
  /** Absent in records from before it existed. */
  problem?: BookProblem | null;
};

export type PendingImport = {
  id: string;
  store: StoreKind;
  name: string;
  size: number;
  updatedAt: number;
} & ({ state: 'staged' } | { state: 'verified'; sha256: string });

export type VerifiedImport = PendingImport & { state: 'verified' };

export type PageResult =
  | { status: 'text'; text: string; truncated: boolean; damaged?: true }
  | { status: 'failed' };

const database = lazyDatabase('reader-library', 1, (db) => {
  db.createObjectStore('books', { keyPath: 'id' }).createIndex('sha256', 'sha256', { unique: true });
  db.createObjectStore('imports', { keyPath: 'id' });
  db.createObjectStore('pages');
});

const pagesOf = (bookId: string) => IDBKeyRange.bound([bookId, 0], [bookId, Infinity]);

async function write(names: string[], change: (transaction: IDBTransaction) => Promise<void> | void) {
  const transaction = (await database()).transaction(names, 'readwrite', { durability: 'strict' });
  const finished = committed(transaction);
  try {
    await change(transaction);
  } catch (error) {
    finished.catch(() => undefined);
    try {
      transaction.abort();
    } catch {
      // A failed request already aborted it.
    }
    throw error;
  }
  await finished;
}

export async function readJournal() {
  const transaction = (await database()).transaction(['books', 'imports'], 'readonly');
  const [books, imports] = await Promise.all([
    result<StoredBook[]>(transaction.objectStore('books').getAll()),
    result<PendingImport[]>(transaction.objectStore('imports').getAll()),
  ]);
  return { books: books.sort((a, b) => b.addedAt - a.addedAt), imports };
}

export async function getBook(id: string): Promise<StoredBook | undefined> {
  return result((await database()).transaction('books').objectStore('books').get(id));
}

export async function findBookByHash(sha256: string): Promise<StoredBook | undefined> {
  return result((await database()).transaction('books').objectStore('books').index('sha256').get(sha256));
}

export async function getImport(id: string): Promise<PendingImport | undefined> {
  return result((await database()).transaction('imports').objectStore('imports').get(id));
}

export function putImport(entry: PendingImport) {
  return write(['imports'], (transaction) => { transaction.objectStore('imports').put(entry); });
}

export function deleteImport(id: string) {
  return write(['imports'], (transaction) => { transaction.objectStore('imports').delete(id); });
}

export type Publication = {
  outcome: 'added' | 'duplicate' | 'repaired';
  book: StoredBook;
  /** Text saved from the broken copy was deleted, because damage can change it. */
  removedText: boolean;
  /** A file that no record references any more. */
  unusedFileId: string | null;
  unusedStore: StoreKind;
};

/**
 * Ends an import. The lookup and the write share one transaction, so two tabs
 * finishing the same PDF get one book even without Web Locks. The staged file has to be
 * committed first, because a delete in another tab can turn a duplicate into the only copy.
 */
export async function publishImport(entry: VerifiedImport, brokenFileId: string | null): Promise<Publication> {
  let publication: Publication | undefined;
  await write(['books', 'imports', 'pages'], async (transaction) => {
    const books = transaction.objectStore('books');
    const existing: StoredBook | undefined = await result(books.index('sha256').get(entry.sha256));
    if (existing && existing.fileId !== brokenFileId) {
      publication = { outcome: 'duplicate', book: existing, removedText: false, unusedFileId: entry.id, unusedStore: entry.store };
    } else if (existing) {
      const book: StoredBook = {
        ...existing, ...nothingRead, fileId: entry.id, store: entry.store, size: entry.size, damaged: false, problem: null,
      };
      books.put(book);
      transaction.objectStore('pages').delete(pagesOf(existing.id));
      publication = { outcome: 'repaired', book, removedText: existing.processedPages > 0, unusedFileId: existing.fileId, unusedStore: existing.store };
    } else {
      const book: StoredBook = {
        id: crypto.randomUUID(),
        fileId: entry.id,
        store: entry.store,
        name: entry.name,
        size: entry.size,
        sha256: entry.sha256,
        addedAt: Date.now(),
        ...nothingRead,
        damaged: false,
      };
      books.put(book);
      publication = { outcome: 'added', book, removedText: false, unusedFileId: null, unusedStore: entry.store };
    }
    transaction.objectStore('imports').delete(entry.id);
  });
  if (!publication) throw new StorageError('io');
  return publication;
}

const nothingRead = { pageCount: null, processedPages: 0, failedPages: 0, damagedPages: 0 };

async function updateBook(transaction: IDBTransaction, id: string, change: (book: StoredBook) => Partial<StoredBook>) {
  const books = transaction.objectStore('books');
  const book: StoredBook | undefined = await result(books.get(id));
  if (!book) throw new StorageError('missing');
  books.put({ ...book, ...change(book) } satisfies StoredBook);
}

/** Saves what was found out about one stored file. A repair may have replaced it in the meantime. */
function setFinding(id: string, fileId: string, finding: Pick<Partial<StoredBook>, 'problem' | 'damaged' | 'pageCount'>) {
  return write(['books'], (transaction) => updateBook(transaction, id, (book) => (
    book.fileId === fileId ? finding : {}
  )));
}

export const setPageCount = (id: string, fileId: string, pageCount: number) => setFinding(id, fileId, { pageCount, problem: null });
export const setProblem = (id: string, fileId: string, problem: BookProblem) => setFinding(id, fileId, { problem });
export const setDamaged = (id: string, fileId: string, damaged: boolean) => setFinding(id, fileId, { damaged });

/** Saves one page and advances the resume point in the same transaction. */
export function checkpointPage(bookId: string, fileId: string, pageIndex: number, page: PageResult) {
  return write(['books', 'pages'], async (transaction) => {
    await updateBook(transaction, bookId, (book) => {
      if (book.fileId !== fileId) throw new StorageError('replaced');
      if (book.processedPages !== pageIndex) throw new StorageError('busy');
      return {
        processedPages: pageIndex + 1,
        failedPages: book.failedPages + (page.status === 'failed' ? 1 : 0),
        damagedPages: (book.damagedPages ?? 0) + (page.status === 'text' && page.damaged ? 1 : 0),
      };
    });
    transaction.objectStore('pages').put(page, [bookId, pageIndex]);
  });
}

export async function getPage(bookId: string, pageIndex: number): Promise<PageResult | undefined> {
  return result((await database()).transaction('pages').objectStore('pages').get([bookId, pageIndex]));
}

/** Returns the deleted record, whose file may be newer than the one the caller knew about. */
export async function deleteBookRecord(id: string): Promise<StoredBook | undefined> {
  let deleted: StoredBook | undefined;
  await write(['books', 'pages'], async (transaction) => {
    const books = transaction.objectStore('books');
    deleted = await result<StoredBook | undefined>(books.get(id));
    books.delete(id);
    transaction.objectStore('pages').delete(pagesOf(id));
  });
  return deleted;
}
