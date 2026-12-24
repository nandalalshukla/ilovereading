import { StorageError, toStorageError } from './errors';
import type { StorageErrorCode } from './errors';
import type { StoreKind } from './file-store';
import { hashChunks, importFile } from './import-file';
import type { ImportOutcome, ImportProgress } from './import-file';
import { getBook, setDamaged } from './journal';
import { opfsWritable } from './opfs-store';
import { stores } from './stores';

export type StorageJob =
  | { type: 'import'; file: File; prefer: StoreKind }
  | { type: 'check'; bookId: string };
export type StorageRequest = StorageJob | { type: 'cancel' };
export type StorageReply =
  | { type: 'progress'; progress: ImportProgress }
  | { type: 'imported'; result: ImportOutcome }
  | { type: 'checked'; intact: boolean }
  | { type: 'failed'; code: StorageErrorCode };

const progressIntervalMs = 100;
const controller = new AbortController();
const { signal } = controller;
const reply = (message: StorageReply) => self.postMessage(message);

let lastProgress = 0;
function onProgress(progress: ImportProgress) {
  const now = performance.now();
  if (now - lastProgress < progressIntervalMs && progress.bytes < progress.total) return;
  lastProgress = now;
  reply({ type: 'progress', progress });
}

async function checkBook(bookId: string) {
  const book = await getBook(bookId);
  if (!book) throw new StorageError('missing');
  const store = stores[book.store];
  const { size, fileId } = book;
  const file = await store.stat(fileId);
  const intact = file?.size === size && await hashChunks(
    size,
    (begin, end) => store.read(fileId, begin, end),
    (_, end) => onProgress({ phase: 'checking', bytes: end, total: size }),
    signal,
  ) === book.sha256;
  await setDamaged(bookId, fileId, !intact);
  return intact;
}

async function run(job: StorageJob): Promise<StorageReply> {
  if (job.type === 'check') return { type: 'checked', intact: await checkBook(job.bookId) };
  const kind = job.prefer === 'opfs' && await opfsWritable() ? 'opfs' : 'indexeddb';
  return { type: 'imported', result: await importFile(job.file, stores[kind], { signal, onProgress }) };
}

self.addEventListener('message', ({ data }: MessageEvent<StorageRequest>) => {
  if (data.type === 'cancel') {
    controller.abort();
    return;
  }
  void run(data)
    .catch((error: unknown): StorageReply => ({ type: 'failed', code: toStorageError(error).code }))
    .then(reply);
});
