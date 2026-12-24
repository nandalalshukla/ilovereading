import { StorageError } from './errors';
import { assertExactRead } from './file-store';
import type { FileStore, StoredFile } from './file-store';
import { assertLogicalId, isLogicalId } from './logical-id';

// These exist in browsers but not in the DOM typings the project compiles against.
interface SyncAccessHandle {
  read(buffer: Uint8Array, options: { at: number }): number;
  write(buffer: Uint8Array, options: { at: number }): number;
  truncate(size: number): void;
  getSize(): number;
  flush(): void;
  close(): void;
}
type WorkerFileHandle = FileSystemFileHandle & {
  createSyncAccessHandle?: () => Promise<SyncAccessHandle>;
  // WebKit rejects the one-argument form, so the directory is always passed.
  move?: (directory: FileSystemDirectoryHandle, name: string) => Promise<void>;
};
type IterableDirectory = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemHandle>;
};

const directoryName = 'reader-files';
const stagedSuffix = '.staged';

async function directory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(directoryName, { create: true });
}

const isNotFound = (error: unknown) => error instanceof DOMException && error.name === 'NotFoundError';

async function find(name: string): Promise<WorkerFileHandle | undefined> {
  try {
    return await (await directory()).getFileHandle(name);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

async function discard(name: string) {
  try {
    await (await directory()).removeEntry(name);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

/**
 * Tries the calls that staging and committing need. Synchronous access handles exist only in
 * dedicated workers, and some browsers expose them without a working implementation.
 */
export async function opfsWritable() {
  const name = `probe-${crypto.randomUUID()}`;
  try {
    const parent = await directory();
    const handle: WorkerFileHandle = await parent.getFileHandle(name, { create: true });
    if (!handle.createSyncAccessHandle || !handle.move) return false;
    (await handle.createSyncAccessHandle()).close();
    await handle.move(parent, `${name}-moved`);
    return true;
  } catch {
    return false;
  } finally {
    await discard(name).catch(() => undefined);
    await discard(`${name}-moved`).catch(() => undefined);
  }
}

export const opfsStore: FileStore = {
  kind: 'opfs',

  async stage(id) {
    assertLogicalId(id);
    const handle: WorkerFileHandle = await (await directory()).getFileHandle(id + stagedSuffix, { create: true });
    if (!handle.createSyncAccessHandle) throw new StorageError('unavailable');
    const access = await handle.createSyncAccessHandle();
    access.truncate(0);
    let size = 0;
    return {
      async write(bytes) {
        // A full disk can surface as a short write instead of an exception.
        if (access.write(bytes, { at: size }) !== bytes.byteLength) throw new StorageError('quota');
        size += bytes.byteLength;
      },
      async flush() {
        access.flush();
        return access.getSize();
      },
      async read(begin, end) {
        const bytes = new Uint8Array(end - begin);
        assertExactRead(bytes.subarray(0, access.read(bytes, { at: begin })), begin, end);
        return bytes;
      },
      async close() {
        access.close();
      },
    };
  },

  async commit(id) {
    assertLogicalId(id);
    const staged = await find(id + stagedSuffix);
    if (!staged) {
      if (await find(id)) return;
      throw new StorageError('missing');
    }
    if (!staged.move) throw new StorageError('unavailable');
    await staged.move(await directory(), id);
  },

  async read(id, begin, end) {
    assertLogicalId(id);
    const handle = await find(id);
    if (!handle) throw new StorageError('missing');
    const bytes = new Uint8Array(await (await handle.getFile()).slice(begin, end).arrayBuffer());
    assertExactRead(bytes, begin, end);
    return bytes;
  },

  async stat(id) {
    assertLogicalId(id);
    const handle = await find(id);
    return handle && { size: (await handle.getFile()).size };
  },

  async remove(id) {
    assertLogicalId(id);
    await discard(id + stagedSuffix);
    await discard(id);
  },

  async list() {
    const files: StoredFile[] = [];
    for await (const handle of (await directory() as IterableDirectory).values()) {
      const staged = handle.name.endsWith(stagedSuffix);
      const id = staged ? handle.name.slice(0, -stagedSuffix.length) : handle.name;
      if (handle.kind !== 'file' || !isLogicalId(id)) continue;
      try {
        const { size } = await (handle as FileSystemFileHandle).getFile();
        files.push({ id, state: staged ? 'staged' : 'committed', size });
      } catch (error) {
        // Another tab can remove a file between listing and reading it.
        if (!isNotFound(error)) throw error;
      }
    }
    return files;
  },
};
