import { StorageError } from './errors';
import type { FileStore, StoredFile } from './file-store';
import { committed, lazyDatabase, result } from './idb';
import { assertLogicalId } from './logical-id';

export const chunkBytes = 1024 * 1024;

const database = lazyDatabase('reader-file-chunks', 1, (db) => {
  db.createObjectStore('files', { keyPath: 'id' });
  db.createObjectStore('chunks');
});

type ReadChunk = (index: number) => Promise<ArrayBuffer | undefined>;

export async function assembleRange(begin: number, end: number, readChunk: ReadChunk) {
  const bytes = new Uint8Array(end - begin);
  for (let position = begin; position < end;) {
    const index = Math.floor(position / chunkBytes);
    const offset = position - index * chunkBytes;
    const length = Math.min(chunkBytes - offset, end - position);
    const chunk = await readChunk(index);
    if (!chunk || chunk.byteLength < offset + length) throw new StorageError('damaged');
    bytes.set(new Uint8Array(chunk, offset, length), position - begin);
    position += length;
  }
  return bytes;
}

const chunkRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity]);

async function readRange(id: string, begin: number, end: number, state: StoredFile['state']) {
  const transaction = (await database()).transaction(['files', 'chunks'], 'readonly');
  const file: StoredFile | undefined = await result(transaction.objectStore('files').get(id));
  if (file?.state !== state) throw new StorageError('missing');
  const chunks = transaction.objectStore('chunks');
  return assembleRange(begin, end, (index) => result<ArrayBuffer | undefined>(chunks.get([id, index])));
}

async function clear(id: string) {
  const transaction = (await database()).transaction(['files', 'chunks'], 'readwrite');
  transaction.objectStore('files').delete(id);
  transaction.objectStore('chunks').delete(chunkRange(id));
  await committed(transaction);
}

export const idbChunkStore: FileStore = {
  kind: 'indexeddb',

  async stage(id) {
    assertLogicalId(id);
    const db = await database();
    const start = db.transaction(['files', 'chunks'], 'readwrite');
    start.objectStore('chunks').delete(chunkRange(id));
    start.objectStore('files').put({ id, state: 'staged', size: 0 } satisfies StoredFile);
    await committed(start);

    const pending = new Uint8Array(chunkBytes);
    let pendingBytes = 0;
    let index = 0;

    async function save(durability: IDBTransactionDurability) {
      const transaction = db.transaction(['files', 'chunks'], 'readwrite', { durability });
      const size = index * chunkBytes + pendingBytes;
      if (pendingBytes > 0) transaction.objectStore('chunks').put(pending.slice(0, pendingBytes).buffer, [id, index]);
      transaction.objectStore('files').put({ id, state: 'staged', size } satisfies StoredFile);
      await committed(transaction);
      return size;
    }

    return {
      async write(bytes) {
        for (let offset = 0; offset < bytes.byteLength;) {
          const part = bytes.subarray(offset, offset + chunkBytes - pendingBytes);
          pending.set(part, pendingBytes);
          pendingBytes += part.byteLength;
          offset += part.byteLength;
          if (pendingBytes === chunkBytes) {
            await save('relaxed');
            index += 1;
            pendingBytes = 0;
          }
        }
      },
      flush: () => save('strict'),
      read: (begin, end) => readRange(id, begin, end, 'staged'),
      close: async () => undefined,
    };
  },

  async commit(id) {
    assertLogicalId(id);
    const transaction = (await database()).transaction('files', 'readwrite', { durability: 'strict' });
    const files = transaction.objectStore('files');
    const file: StoredFile | undefined = await result(files.get(id));
    if (!file) throw new StorageError('missing');
    files.put({ ...file, state: 'committed' } satisfies StoredFile);
    await committed(transaction);
  },

  async read(id, begin, end) {
    assertLogicalId(id);
    return readRange(id, begin, end, 'committed');
  },

  async stat(id) {
    assertLogicalId(id);
    const transaction = (await database()).transaction(['files', 'chunks'], 'readonly');
    const file: StoredFile | undefined = await result(transaction.objectStore('files').get(id));
    if (file?.state !== 'committed') return undefined;
    // The record alone would still report the full size after chunks were lost.
    const chunks = await result(transaction.objectStore('chunks').count(chunkRange(id)));
    return { size: chunks === Math.ceil(file.size / chunkBytes) ? file.size : chunks * chunkBytes };
  },

  async remove(id) {
    assertLogicalId(id);
    await clear(id);
  },

  async list() {
    const transaction = (await database()).transaction('files', 'readonly');
    return result<StoredFile[]>(transaction.objectStore('files').getAll());
  },
};
