import type { FileStore, StoreKind } from './file-store';
import { idbChunkStore } from './idb-chunk-store';
import { opfsStore } from './opfs-store';

export const stores: Record<StoreKind, FileStore> = { opfs: opfsStore, indexeddb: idbChunkStore };

export async function opfsReachable() {
  try {
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

export async function reachableStores(): Promise<FileStore[]> {
  return (await opfsReachable()) ? [opfsStore, idbChunkStore] : [idbChunkStore];
}
