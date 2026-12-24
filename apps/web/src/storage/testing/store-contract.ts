import { StorageError } from '../errors';
import type { StorageErrorCode } from '../errors';
import type { FileStore } from '../file-store';
import { newId } from '../logical-id';

const mebibyte = 1024 * 1024;
const pattern = (length: number, seed = 0) => (
  Uint8Array.from({ length }, (_, index) => (index * 31 + (index >> 8) + seed) % 251)
);

function equal(actual: unknown, expected: unknown, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function sameBytes(actual: Uint8Array, expected: Uint8Array, what: string) {
  equal(actual.byteLength, expected.byteLength, `${what} length`);
  const difference = actual.findIndex((byte, index) => byte !== expected[index]);
  if (difference !== -1) throw new Error(`${what}: byte ${difference} differs`);
}

const failure = (run: () => Promise<unknown>) => run().then(() => undefined, (reason: unknown) => reason);

async function failsWith(code: StorageErrorCode, run: () => Promise<unknown>) {
  const error = await failure(run);
  if (!(error instanceof StorageError) || error.code !== code) throw new Error(`expected ${code}, got ${String(error)}`);
}

async function save(store: FileStore, bytes: Uint8Array<ArrayBuffer>, id = newId()) {
  const staged = await store.stage(id);
  await staged.write(bytes);
  await staged.flush();
  await staged.close();
  return id;
}

const cases: Record<string, (store: FileStore) => Promise<void>> = {
  async 'hides a staged file until it is committed'(store) {
    const bytes = pattern(1000);
    const id = await save(store, bytes);
    equal(await store.stat(id), undefined, 'stat before commit');
    await failsWith('missing', () => store.read(id, 0, 10));
    await store.commit(id);
    equal(await store.stat(id), { size: 1000 }, 'stat after commit');
    sameBytes(await store.read(id, 0, 1000), bytes, 'content');
  },

  async 'joins uneven writes and reads any range'(store) {
    const bytes = pattern(3 * mebibyte + 12_345);
    const id = newId();
    const staged = await store.stage(id);
    let begin = 0;
    for (const end of [1, 700_001, mebibyte, 2_500_000, bytes.byteLength]) {
      await staged.write(bytes.slice(begin, end));
      begin = end;
    }
    equal(await staged.flush(), bytes.byteLength, 'flushed size');
    sameBytes(await staged.read(mebibyte - 5, mebibyte + 5), bytes.slice(mebibyte - 5, mebibyte + 5), 'staged range');
    await staged.close();
    await store.commit(id);
    const ranges = [[0, 1], [mebibyte - 1, 2 * mebibyte + 1], [bytes.byteLength - 7, bytes.byteLength]] as const;
    for (const [from, to] of ranges) sameBytes(await store.read(id, from, to), bytes.slice(from, to), `range from ${from}`);
  },

  async 'restarts a staged file from empty'(store) {
    const id = await save(store, pattern(2_000_000));
    await save(store, pattern(10, 7), id);
    await store.commit(id);
    equal(await store.stat(id), { size: 10 }, 'size');
    sameBytes(await store.read(id, 0, 10), pattern(10, 7), 'content');
  },

  async 'commits twice without harm and refuses an unknown id'(store) {
    const id = await save(store, pattern(10));
    await store.commit(id);
    await store.commit(id);
    equal(await store.stat(id), { size: 10 }, 'size');
    await failsWith('missing', () => store.commit(newId()));
  },

  async 'reports reads past the end as damage'(store) {
    const id = await save(store, pattern(10));
    await store.commit(id);
    await failsWith('damaged', () => store.read(id, 5, 11));
    await failsWith('missing', () => store.read(newId(), 0, 1));
  },

  async 'lists and removes staged and committed files'(store) {
    const staged = await save(store, pattern(5));
    const done = await save(store, pattern(6));
    await store.commit(done);
    const mine = async () => (await store.list())
      .filter(({ id }) => id === staged || id === done)
      .map(({ state, size }) => ({ state, size }))
      .sort((a, b) => a.size - b.size);
    equal(await mine(), [{ state: 'staged', size: 5 }, { state: 'committed', size: 6 }], 'list');
    await store.remove(staged);
    await store.remove(done);
    await store.remove(newId());
    equal(await mine(), [], 'list after removal');
    await failsWith('missing', () => store.read(done, 0, 1));
  },

  async 'accepts only generated ids'(store) {
    for (const id of ['../escape', 'my book.pdf', '', `${newId()}/x`]) {
      if (!(await failure(() => store.stage(id)) instanceof TypeError)) throw new Error(`accepted "${id}"`);
    }
  },
};

/** Runs in a dedicated worker, where every adapter can write. Maps each case to "passed" or its error. */
export async function runStoreContract(store: FileStore) {
  const results: Record<string, string> = {};
  for (const [name, run] of Object.entries(cases)) {
    results[name] = await run(store).then(() => 'passed', String);
  }
  for (const { id } of await store.list()) await store.remove(id);
  return results;
}
