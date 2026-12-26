import { StorageError } from './errors';

export type StoreKind = 'opfs' | 'indexeddb';
export type StoredFile = { id: string; state: 'staged' | 'committed'; size: number };

/** A copy in progress. Its bytes are invisible to `read` and `stat` until `commit`. */
export interface StagedFile {
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Forces written bytes to storage and returns the stored size. */
  flush(): Promise<number>;
  read(begin: number, end: number): Promise<Uint8Array<ArrayBuffer>>;
  close(): Promise<void>;
}

/** Immutable binary files addressed by logical id. User file names never reach this layer. */
export interface FileStore {
  readonly kind: StoreKind;
  /** Starts an empty copy, replacing any earlier staged copy with the same id. */
  stage(id: string): Promise<StagedFile>;
  /** Publishes a closed staged copy. Repeating it for a committed id is harmless. */
  commit(id: string): Promise<void>;
  /** Reads exactly [begin, end) of a committed file, or fails as missing or damaged. */
  read(id: string, begin: number, end: number): Promise<Uint8Array<ArrayBuffer>>;
  stat(id: string): Promise<{ size: number } | undefined>;
  /** Removes staged and committed data. Unknown ids are ignored. */
  remove(id: string): Promise<void>;
  list(): Promise<StoredFile[]>;
}

export function assertExactRead(bytes: Uint8Array, begin: number, end: number) {
  if (bytes.byteLength !== end - begin) throw new StorageError('damaged');
}
