import { createSHA256 } from 'hash-wasm';
import { StorageError, toStorageError } from './errors';
import type { FileStore, StagedFile } from './file-store';
import { deleteImport, findBookByHash, publishImport, putImport } from './journal';
import type { PendingImport, Publication, StoredBook, VerifiedImport } from './journal';
import { hasLocks, heartbeatMs, holding, importLock } from './locks';
import { newId } from './logical-id';
import { stores } from './stores';

export const copyChunkBytes = 4 * 1024 * 1024;
const safetyMarginBytes = 16 * 1024 * 1024;

export type ImportProgress = { phase: 'copying' | 'checking' | 'comparing'; bytes: number; total: number };
export type ImportOutcome = {
  outcome: Publication['outcome'];
  book: StoredBook;
  removedText: Publication['removedText'];
  copyMs: number;
  checkMs: number;
};
type Options = { signal: AbortSignal; onProgress: (progress: ImportProgress) => void };

export async function hashChunks(
  size: number,
  readChunk: (begin: number, end: number) => Promise<Uint8Array<ArrayBuffer>>,
  onChunk: (chunk: Uint8Array<ArrayBuffer>, end: number) => Promise<void> | void,
  signal: AbortSignal,
) {
  const hash = await createSHA256();
  hash.init();
  for (let begin = 0; begin < size;) {
    if (signal.aborted) throw new StorageError('cancelled');
    const end = Math.min(begin + copyChunkBytes, size);
    const chunk = await readChunk(begin, end);
    hash.update(chunk);
    await onChunk(chunk, end);
    begin = end;
  }
  return hash.digest('hex');
}

async function readSource(file: Blob, begin: number, end: number) {
  try {
    const bytes = new Uint8Array(await file.slice(begin, end).arrayBuffer());
    if (bytes.byteLength === end - begin) return bytes;
  } catch (cause) {
    throw new StorageError('source-unreadable', { cause });
  }
  throw new StorageError('source-unreadable');
}

export async function assertPdf(file: Blob) {
  if (file.size === 0) throw new StorageError('empty');
  const header = await readSource(file, 0, Math.min(1024, file.size));
  if (!new TextDecoder('latin1').decode(header).includes('%PDF-')) throw new StorageError('not-pdf');
}

/** Estimates are approximate, so a write can still run out of space after this passes. */
export async function assertSpace(size: number) {
  const { quota, usage } = await navigator.storage.estimate();
  if (quota !== undefined && size + safetyMarginBytes > quota - (usage ?? 0)) throw new StorageError('quota');
}

/** Compares every stored byte with the fingerprint taken at import. */
export async function matchesFingerprint(book: StoredBook, { signal, onProgress }: Options, phase: ImportProgress['phase']) {
  const store = stores[book.store];
  const { fileId, size, sha256 } = book;
  const file = await store.stat(fileId);
  if (file?.size !== size) return false;
  return await hashChunks(
    size,
    (begin, end) => store.read(fileId, begin, end),
    (_, end) => onProgress({ phase, bytes: end, total: size }),
    signal,
  ) === sha256;
}

/** Any failure to read the old copy counts as damage, because an intact one is at hand to replace it. */
async function isIntact(book: StoredBook, options: Options) {
  if (book.damaged) return false;
  try {
    return await matchesFingerprint(book, options, 'comparing');
  } catch (error) {
    if (options.signal.aborted) throw error;
    return false;
  }
}

/** Publishes a verified copy. Recovery uses this too when an import died just before its last step. */
export async function finishImport(entry: VerifiedImport, options: Options = {
  signal: new AbortController().signal, onProgress: () => undefined,
}): Promise<Publication> {
  await stores[entry.store].commit(entry.id);
  const existing = await findBookByHash(entry.sha256);
  const brokenFileId = existing && !await isIntact(existing, options) ? existing.fileId : null;
  const publication = await publishImport(entry, brokenFileId);
  if (publication.unusedFileId) {
    // The result is already durable. Recovery removes the file later if this fails.
    await stores[publication.unusedStore].remove(publication.unusedFileId).catch(() => undefined);
  }
  return publication;
}

export async function importFile(
  file: File, store: FileStore, { signal, onProgress }: Options,
): Promise<ImportOutcome> {
  await assertPdf(file);
  await assertSpace(file.size);
  const id = newId();
  const total = file.size;

  return holding(importLock(id), async () => {
    const entry: PendingImport = {
      id, store: store.kind, name: file.name, size: total, state: 'staged', updatedAt: Date.now(),
    };
    let lastBeat = entry.updatedAt;
    const beat = async () => {
      if (hasLocks() || Date.now() - lastBeat < heartbeatMs) return;
      lastBeat = Date.now();
      await putImport({ ...entry, updatedAt: lastBeat });
    };
    let staged: StagedFile | undefined;
    try {
      await putImport(entry);
      staged = await store.stage(id);
      const target = staged;

      const started = performance.now();
      const sourceHash = await hashChunks(total, (begin, end) => readSource(file, begin, end), async (chunk, end) => {
        await target.write(chunk);
        onProgress({ phase: 'copying', bytes: end, total });
        await beat();
      }, signal);
      const storedSize = await target.flush();
      const copied = performance.now();

      const storedHash = storedSize === total
        ? await hashChunks(total, (begin, end) => target.read(begin, end), async (_, end) => {
          onProgress({ phase: 'checking', bytes: end, total });
          await beat();
        }, signal)
        : '';
      if (storedHash !== sourceHash) throw new StorageError('copy-mismatch');
      const checked = performance.now();
      await target.close();
      staged = undefined;

      const verified: VerifiedImport = { ...entry, state: 'verified', sha256: sourceHash, updatedAt: Date.now() };
      await putImport(verified);
      const { outcome, book, removedText } = await finishImport(verified, { signal, onProgress });
      return { outcome, book, removedText, copyMs: copied - started, checkMs: checked - copied };
    } catch (error) {
      await staged?.close().catch(() => undefined);
      // Both steps are repeated by recovery if they fail here.
      await store.remove(id).catch(() => undefined);
      await deleteImport(id).catch(() => undefined);
      throw toStorageError(error);
    }
  });
}
