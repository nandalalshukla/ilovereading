import { displayName } from '../file-name';
import { explain, StorageError, toStorageError } from './errors';
import type { ImportProgress } from './import-file';
import type { StoredBook } from './journal';
import { countPages } from './open-stored-pdf';
import { processBook } from './process-pages';
import { deleteBook } from './recover';
import { checkStoredBook, importPdf } from './storage-jobs';

export type Message = {
  tone: 'info' | 'error';
  text: string;
  /** Set when the message belongs in the row of one stored file. */
  bookId?: string;
};
export type Activity = {
  copying: { name: string; purpose: 'import' | 'check'; progress: ImportProgress | null; cancelling: boolean } | null;
  /** Books whose pages are being counted. Counting never holds up an import. */
  counting: ReadonlySet<string>;
  processing: { bookId: string; done: number; total: number | null } | null;
  message: Message | null;
  /** Changes whenever the stored library changed, in this tab or another one. */
  revision: number;
};

// Work outlives the panel, so switching views does not cancel an import.
let activity: Activity = {
  copying: null, counting: new Set(), processing: null, message: null, revision: 0,
};
let copyController: AbortController | undefined;
const counters = new Map<string, AbortController>();
let processController: AbortController | undefined;
let processRun: Promise<void> | undefined;
const listeners = new Set<() => void>();

function update(change: Partial<Activity>) {
  activity = { ...activity, ...change };
  for (const listener of listeners) listener();
}

const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('reader-storage') : null;
channel?.addEventListener('message', () => update({ revision: activity.revision + 1 }));

export function libraryChanged(change: Partial<Activity> = {}) {
  update({ ...change, revision: activity.revision + 1 });
  channel?.postMessage('changed');
}

export const getActivity = () => activity;

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const showMessage = (message: Message | null) => update({ message });

function failure(error: unknown, name: string, bookId?: string): Message {
  return { tone: 'error', text: explain(toStorageError(error).code, displayName(name)), ...(bookId && { bookId }) };
}

const outcomeText = {
  added: (name: string) => `Added ${name}.`,
  duplicate: (name: string) => `This PDF is already stored as ${name}. Nothing was added.`,
  repaired: (name: string) => `Repaired the stored copy of ${name}.`,
};

type CopyOptions = { signal: AbortSignal; onProgress: (progress: ImportProgress) => void };

/** Runs one copy or check at a time. Resolves to undefined when it did not finish. */
async function copy<T>(purpose: 'import' | 'check', { name, bookId }: { name: string; bookId?: string }, run: (
  options: CopyOptions,
) => Promise<{ value: T; message: Message }>): Promise<T | undefined> {
  if (activity.copying) return undefined;
  copyController = new AbortController();
  update({ copying: { name, purpose, progress: null, cancelling: false }, message: null });
  try {
    const { value, message } = await run({
      signal: copyController.signal,
      onProgress: (progress) => {
        if (activity.copying) update({ copying: { ...activity.copying, progress } });
      },
    });
    libraryChanged({ copying: null, message });
    return value;
  } catch (error) {
    const stopped = error instanceof StorageError && error.code === 'cancelled';
    const stoppedText = purpose === 'import' ? `Cancelled. ${displayName(name)} was not added.` : 'Check cancelled.';
    libraryChanged({
      copying: null, message: stopped ? { tone: 'info', text: stoppedText } : failure(error, name, bookId),
    });
    return undefined;
  }
}

export async function startImport(file: File) {
  const book = await copy('import', file, async (options) => {
    const { outcome, book, removedText } = await importPdf(file, options);
    // A count of the replaced copy would end with the wrong answer.
    if (outcome === 'repaired') stopCounting(book.id);
    const extractAgain = removedText ? ' The text saved from the damaged copy was removed. Extract it again.' : '';
    return { value: book, message: { tone: 'info', text: outcomeText[outcome](displayName(book.name)) + extractAgain } };
  });
  // The original is kept even when it cannot be opened yet. Adding it again tries once more.
  if (book && book.pageCount === null) await startCounting(book);
}

export async function startCheck({ id, name }: StoredBook) {
  await copy('check', { name, bookId: id }, async (options) => {
    const intact = await checkStoredBook(id, options);
    return {
      value: intact,
      message: intact
        ? { tone: 'info', text: `${displayName(name)} matches the original.` }
        : failure(new StorageError('damaged'), name, id),
    };
  });
}

function countersChanged() {
  update({ counting: new Set(counters.keys()) });
}

export async function startCounting({ id, name }: StoredBook) {
  if (counters.has(id)) return;
  const controller = new AbortController();
  counters.set(id, controller);
  countersChanged();
  let message: Message | undefined;
  try {
    await countPages(id, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) message = failure(error, name, id);
  }
  // A cancelled count has already made room for a new one.
  if (counters.get(id) === controller) counters.delete(id);
  countersChanged();
  libraryChanged(message && { message });
}

export function stopCounting(bookId: string) {
  counters.get(bookId)?.abort();
  counters.delete(bookId);
  countersChanged();
}

export function cancelCopy() {
  if (activity.copying) update({ copying: { ...activity.copying, cancelling: true } });
  copyController?.abort();
}

export function startProcessing(book: StoredBook) {
  if (activity.processing) return;
  // Extraction counts the pages itself.
  stopCounting(book.id);
  const controller = new AbortController();
  processController = controller;
  update({ processing: { bookId: book.id, done: book.processedPages, total: book.pageCount }, message: null });
  processRun = processBook(book.id, {
    signal: controller.signal,
    onProgress: (done, total) => update({ processing: { bookId: book.id, done, total } }),
  }).then(
    () => controller.signal.aborted ? null : { tone: 'info' as const, text: `Saved the text of ${displayName(book.name)}.` },
    (error: unknown) => failure(error, book.name, book.id),
  ).then((message) => libraryChanged({ processing: null, ...(message && { message }) }));
}

export async function pauseProcessing() {
  processController?.abort();
  await processRun;
}

export async function removeBook(book: StoredBook) {
  stopCounting(book.id);
  if (activity.processing?.bookId === book.id) await pauseProcessing();
  try {
    await deleteBook(book);
    libraryChanged({ message: { tone: 'info', text: `Deleted ${displayName(book.name)}.` } });
  } catch (error) {
    libraryChanged({ message: failure(error, book.name, book.id) });
  }
}
