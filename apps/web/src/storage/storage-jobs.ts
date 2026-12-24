import { StorageError } from './errors';
import type { ImportOutcome, ImportProgress } from './import-file';
import type { StorageJob, StorageReply, StorageRequest } from './import-worker';
import { opfsReachable } from './stores';

type Options = { signal: AbortSignal; onProgress: (progress: ImportProgress) => void };
type Finished = Extract<StorageReply, { type: 'imported' | 'checked' }>;

function runJob(job: StorageJob, { signal, onProgress }: Options): Promise<Finished> {
  if (signal.aborted) return Promise.reject(new StorageError('cancelled'));
  const worker = new Worker(new URL('./import-worker.ts', import.meta.url), { type: 'module' });
  const send = (message: StorageRequest) => worker.postMessage(message);
  // Cancelling asks instead of terminating, so the worker can remove its own staged copy.
  const cancel = () => send({ type: 'cancel' });
  return new Promise<Finished>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<StorageReply>) => {
      if (data.type === 'progress') onProgress(data.progress);
      else if (data.type === 'failed') reject(new StorageError(data.code));
      else resolve(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      reject(new StorageError('io', { cause: event.message }));
    };
    signal.addEventListener('abort', cancel, { once: true });
    send(job);
  }).finally(() => {
    signal.removeEventListener('abort', cancel);
    worker.terminate();
  });
}

export async function importPdf(file: File, options: Options): Promise<ImportOutcome> {
  const prefer = await opfsReachable() ? 'opfs' : 'indexeddb';
  const reply = await runJob({ type: 'import', file, prefer }, options);
  if (reply.type !== 'imported') throw new StorageError('io');
  const { copyMs, checkMs } = reply.result;
  // User timings, read by scripts/large-pdf-measure.mjs and visible in browser profilers.
  performance.measure('storage-copy', { start: 0, duration: copyMs });
  performance.measure('storage-check', { start: 0, duration: checkMs });
  return reply.result;
}

/** Re-reads the whole stored file and compares it with the fingerprint taken at import. */
export async function checkStoredBook(bookId: string, options: Options): Promise<boolean> {
  const reply = await runJob({ type: 'check', bookId }, options);
  if (reply.type !== 'checked') throw new StorageError('io');
  return reply.intact;
}
