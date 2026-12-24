import { StorageError, toStorageError } from './errors';
import type { ImportProgress } from './import-file';
import type { StoredBook } from './journal';
import { countPages } from './open-stored-pdf';
import { processBook } from './process-pages';
import { deleteBook } from './recover';
import { checkStoredBook, importPdf } from './storage-jobs';

export type Message = { tone: 'info' | 'error'; text: string };
export type Activity = {
  copying: { name: string; purpose: 'import' | 'check'; progress: ImportProgress | null; cancelling: boolean } | null;
  processing: { bookId: string; done: number; total: number | null } | null;
  message: Message | null;
  /** Changes whenever the stored library changed, in this tab or another one. */
  revision: number;
};

// Work outlives the panel, so switching views does not cancel an import.
let activity: Activity = { copying: null, processing: null, message: null, revision: 0 };
let copyController: AbortController | undefined;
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
const failure = (error: unknown): Message => ({ tone: 'error', text: toStorageError(error).message });

const outcomeText = {
  added: (name: string) => `Added ${name}.`,
  duplicate: (name: string) => `This PDF is already stored as ${name}. Nothing was added.`,
  repaired: (name: string) => `Repaired the stored copy of ${name}.`,
};

async function copy(name: string, purpose: 'import' | 'check', run: (options: {
  signal: AbortSignal; onProgress: (progress: ImportProgress) => void;
}) => Promise<Message>) {
  if (activity.copying) return;
  copyController = new AbortController();
  update({ copying: { name, purpose, progress: null, cancelling: false }, message: null });
  let message: Message;
  try {
    message = await run({
      signal: copyController.signal,
      onProgress: (progress) => {
        if (activity.copying) update({ copying: { ...activity.copying, progress } });
      },
    });
  } catch (error) {
    const stopped = error instanceof StorageError && error.code === 'cancelled';
    message = stopped
      ? { tone: 'info', text: purpose === 'import' ? `Cancelled. ${name} was not added.` : 'Check cancelled.' }
      : failure(error);
  }
  libraryChanged({ copying: null, message });
}

export function startImport(file: File) {
  return copy(file.name, 'import', async (options) => {
    const { outcome, book } = await importPdf(file, options);
    const text = outcomeText[outcome](book.name);
    if (book.pageCount !== null) return { tone: 'info', text };
    // The original is kept even when it cannot be opened yet.
    return countPages(book.id).then(
      (): Message => ({ tone: 'info', text }),
      (error: unknown): Message => ({ tone: 'error', text: `${text} ${toStorageError(error).message}` }),
    );
  });
}

export function startCheck(book: StoredBook) {
  return copy(book.name, 'check', async (options) => (
    await checkStoredBook(book.id, options)
      ? { tone: 'info', text: `${book.name} matches the original.` }
      : { tone: 'error', text: new StorageError('damaged').message }
  ));
}

export function cancelCopy() {
  if (activity.copying) update({ copying: { ...activity.copying, cancelling: true } });
  copyController?.abort();
}

export function startProcessing(book: StoredBook) {
  if (activity.processing) return;
  const controller = new AbortController();
  processController = controller;
  update({ processing: { bookId: book.id, done: book.processedPages, total: book.pageCount }, message: null });
  processRun = processBook(book.id, {
    signal: controller.signal,
    onProgress: (done, total) => update({ processing: { bookId: book.id, done, total } }),
  }).then(
    () => controller.signal.aborted ? null : { tone: 'info' as const, text: `Finished reading ${book.name}.` },
    failure,
  ).then((message) => libraryChanged({ processing: null, ...(message && { message }) }));
}

export async function pauseProcessing() {
  processController?.abort();
  await processRun;
}

export async function removeBook(book: StoredBook) {
  if (activity.processing?.bookId === book.id) await pauseProcessing();
  try {
    await deleteBook(book);
    libraryChanged({ message: { tone: 'info', text: `Deleted ${book.name}.` } });
  } catch (error) {
    libraryChanged({ message: failure(error) });
  }
}
