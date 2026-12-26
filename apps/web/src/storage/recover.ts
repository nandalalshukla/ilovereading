import { toStorageError } from './errors';
import type { FileStore } from './file-store';
import { finishImport } from './import-file';
import { deleteBookRecord, deleteImport, getImport, readJournal } from './journal';
import type { PendingImport, StoredBook } from './journal';
import { hasLocks, ifFree, importLock, looksAbandoned } from './locks';
import { reachableStores, stores } from './stores';

export type BookHealth = 'ok' | 'missing' | 'damaged' | 'unknown';
export type LibraryEntry = { book: StoredBook; health: BookHealth };
export type Recovery = { discarded: string[]; finished: string[] };

export async function bookHealth(book: StoredBook): Promise<BookHealth> {
  try {
    const file = await stores[book.store].stat(book.fileId);
    if (!file) return 'missing';
    return book.damaged || file.size !== book.size ? 'damaged' : 'ok';
  } catch {
    return 'unknown';
  }
}

export async function listLibrary(): Promise<LibraryEntry[]> {
  const { books } = await readJournal();
  return Promise.all(books.map(async (book) => ({ book, health: await bookHealth(book) })));
}

async function settleImport({ id }: PendingImport, recovery: Recovery) {
  // Its owner may have finished between listing and getting the lock.
  const entry = await getImport(id);
  if (!entry || (!hasLocks() && !looksAbandoned(entry.updatedAt, Date.now()))) return;
  if (entry.state === 'verified') {
    try {
      await finishImport(entry);
      recovery.finished.push(entry.name);
      return;
    } catch (error) {
      // Only a lost copy is hopeless. Anything else is retried on the next start.
      if (toStorageError(error).code !== 'missing') throw error;
    }
  }
  await stores[entry.store].remove(id);
  await deleteImport(id);
  recovery.discarded.push(entry.name);
}

/**
 * Settles whatever a closed tab or crash left behind. Work owned by a live tab
 * is left alone. A step that fails here is retried the next time the app opens.
 */
export async function recoverStorage(): Promise<Recovery> {
  const recovery: Recovery = { discarded: [], finished: [] };
  // Files are listed before the journal. A file whose import finishes in between is then
  // found in the journal, never mistaken for an orphan.
  const files: { store: FileStore; id: string }[] = [];
  for (const store of await reachableStores()) {
    for (const { id } of await store.list()) files.push({ store, id });
  }
  const { books, imports } = await readJournal();
  for (const entry of imports) {
    await ifFree(importLock(entry.id), () => settleImport(entry, recovery)).catch(() => false);
  }
  const referenced = new Set([...books.map((book) => book.fileId), ...imports.map((entry) => entry.id)]);
  for (const { store, id } of files) {
    if (!referenced.has(id)) await ifFree(importLock(id), () => store.remove(id)).catch(() => false);
  }
  return recovery;
}

/** The record goes first: a crash in between leaves an orphan file, not a broken book. */
export async function deleteBook(book: StoredBook) {
  const { store, fileId } = await deleteBookRecord(book.id) ?? book;
  await stores[store].remove(fileId).catch(() => undefined);
}
