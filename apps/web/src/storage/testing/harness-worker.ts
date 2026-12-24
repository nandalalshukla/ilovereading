// Bundled by tests/storage.spec.ts only. The app never loads it.
import type { StoreKind } from '../file-store';
import { hashChunks } from '../import-file';
import { putImport } from '../journal';
import { newId } from '../logical-id';
import { opfsWritable } from '../opfs-store';
import { stores } from '../stores';
import { runStoreContract } from './store-contract';

export type HarnessRequest =
  | { type: 'contract'; kind: StoreKind }
  /** Leaves storage as a crash would: before the file is published, just after, or without a journal entry. */
  | { type: 'crash'; bytes: Uint8Array<ArrayBuffer>; name: string; at: 'verified' | 'file-published' | 'no-journal' };

async function crash({ bytes, name, at }: Extract<HarnessRequest, { type: 'crash' }>) {
  const id = newId();
  const store = stores.opfs;
  const size = bytes.byteLength;
  const staged = await store.stage(id);
  await staged.write(bytes);
  await staged.flush();
  await staged.close();
  if (at === 'file-published') await store.commit(id);
  if (at === 'no-journal') return;
  const sha256 = await hashChunks(
    size, async (begin, end) => bytes.slice(begin, end), () => undefined, new AbortController().signal,
  );
  await putImport({ id, store: 'opfs', name, size, state: 'verified', sha256, updatedAt: 0 });
}

async function handle(request: HarnessRequest) {
  if (request.type === 'crash') return crash(request);
  if (request.kind === 'opfs' && !await opfsWritable()) return 'unsupported';
  return runStoreContract(stores[request.kind]);
}

self.addEventListener('message', ({ data }: MessageEvent<HarnessRequest>) => {
  void handle(data).catch(String).then((reply) => self.postMessage(reply));
});
