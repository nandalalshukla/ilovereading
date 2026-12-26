// Bundled by tests/storage.spec.ts only. The app never loads it.
import type { StoreKind } from '../file-store';
import { finishImport, hashChunks } from '../import-file';
import { findBookByHash, putImport } from '../journal';
import type { VerifiedImport } from '../journal';
import { newId } from '../logical-id';
import { opfsWritable } from '../opfs-store';
import { deleteBook } from '../recover';
import { stores } from '../stores';
import { runStoreContract } from './store-contract';

export type HarnessRequest =
  | { type: 'contract'; kind: StoreKind }
  /** Leaves storage as a crash would: before the file is published, just after, or without a journal entry. */
  | { type: 'crash'; bytes: Uint8Array<ArrayBuffer>; name: string; at: 'verified' | 'file-published' | 'no-journal' }
  /** Imports a PDF that is already stored, and deletes the stored book while its file is being inspected. */
  | { type: 'delete-during-import'; bytes: Uint8Array<ArrayBuffer>; name: string; after: 'stat' | 'read' };

async function stageCopy(bytes: Uint8Array<ArrayBuffer>) {
  const id = newId();
  const staged = await stores.opfs.stage(id);
  await staged.write(bytes);
  await staged.flush();
  await staged.close();
  return id;
}

async function putVerified(id: string, bytes: Uint8Array<ArrayBuffer>, name: string) {
  const size = bytes.byteLength;
  const sha256 = await hashChunks(
    size, async (begin, end) => bytes.slice(begin, end), () => undefined, new AbortController().signal,
  );
  const entry: VerifiedImport = { id, store: 'opfs', name, size, state: 'verified', sha256, updatedAt: 0 };
  await putImport(entry);
  return entry;
}

async function crash({ bytes, name, at }: Extract<HarnessRequest, { type: 'crash' }>) {
  const id = await stageCopy(bytes);
  if (at === 'file-published') await stores.opfs.commit(id);
  if (at !== 'no-journal') await putVerified(id, bytes, name);
}

async function deleteDuringImport({ bytes, name, after }: Extract<HarnessRequest, { type: 'delete-during-import' }>) {
  const entry = await putVerified(await stageCopy(bytes), bytes, name);
  const existing = await findBookByHash(entry.sha256);
  if (!existing) throw new Error('The PDF has to be stored first.');
  const store = stores.opfs;
  const { stat, read } = store;
  const deleteOnce = async () => {
    Object.assign(store, { stat, read });
    await deleteBook(existing);
  };
  if (after === 'stat') {
    store.stat = async (id) => {
      const file = await stat(id);
      await deleteOnce();
      return file;
    };
  } else {
    store.read = async (id, begin, end) => {
      const part = await read(id, begin, end);
      await deleteOnce();
      return part;
    };
  }
  return (await finishImport(entry)).outcome;
}

async function handle(request: HarnessRequest) {
  if (request.type === 'crash') return crash(request);
  if (request.type === 'delete-during-import') return deleteDuringImport(request);
  if (request.kind === 'opfs' && !await opfsWritable()) return 'unsupported';
  return runStoreContract(stores[request.kind]);
}

self.addEventListener('message', ({ data }: MessageEvent<HarnessRequest>) => {
  void handle(data).catch(String).then((reply) => self.postMessage(reply));
});
