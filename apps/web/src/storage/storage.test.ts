import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError, toStorageError } from './errors';
import { formatBytes, plural } from './format';
import { assembleRange, chunkBytes } from './idb-chunk-store';
import { assertPdf, assertSpace, copyChunkBytes, hashChunks } from './import-file';
import { looksAbandoned } from './locks';
import { assertLogicalId, newId } from './logical-id';

const code = (value: string) => expect.objectContaining({ code: value });
const live = () => new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe('storage errors', () => {
  it.each([
    [new DOMException('', 'QuotaExceededError'), 'quota'],
    [new DOMException('', 'NotFoundError'), 'missing'],
    [Object.assign(new Error(), { name: 'PasswordException' }), 'password'],
    [new StorageError('busy'), 'busy'],
    ['unexpected', 'io'],
  ])('maps %s to %s', (cause, expected) => {
    expect(toStorageError(cause)).toEqual(code(expected));
  });
});

describe('logical ids', () => {
  it('accepts generated ids only', () => {
    expect(() => assertLogicalId(newId())).not.toThrow();
    for (const id of ['../secret', 'book.pdf', '', `${newId()}\n`]) expect(() => assertLogicalId(id)).toThrow(TypeError);
  });
});

describe('chunked ranges', () => {
  const chunks = [new Uint8Array(chunkBytes).fill(1).buffer, new Uint8Array(chunkBytes).fill(2).buffer, new Uint8Array(3).fill(3).buffer];
  const read = async (index: number) => chunks[index];

  it('joins neighbouring chunks', async () => {
    expect([...await assembleRange(chunkBytes - 1, chunkBytes + 1, read)]).toEqual([1, 2]);
    expect([...await assembleRange(2 * chunkBytes - 1, 2 * chunkBytes + 3, read)]).toEqual([2, 3, 3, 3]);
  });

  it('reports absent and short chunks as damage', async () => {
    await expect(assembleRange(0, 2, async () => undefined)).rejects.toEqual(code('damaged'));
    await expect(assembleRange(2 * chunkBytes, 2 * chunkBytes + 4, read)).rejects.toEqual(code('damaged'));
  });
});

describe('import checks', () => {
  it('hashes in bounded chunks to the standard SHA-256', async () => {
    const bytes = new Uint8Array(2 * copyChunkBytes + 17).map((_, index) => index % 253);
    const sizes: number[] = [];
    const hash = await hashChunks(
      bytes.byteLength, async (begin, end) => bytes.slice(begin, end), (chunk) => { sizes.push(chunk.byteLength); }, live(),
    );
    expect(hash).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(sizes).toEqual([copyChunkBytes, copyChunkBytes, 17]);
  });

  it('stops at the next chunk after a cancel', async () => {
    const controller = new AbortController();
    const read = vi.fn(async (begin: number, end: number) => new Uint8Array(end - begin));
    await expect(hashChunks(3 * copyChunkBytes, read, () => controller.abort(), controller.signal))
      .rejects.toEqual(code('cancelled'));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('checks the header', async () => {
    await expect(assertPdf(new Blob(['junk %PDF-1.7']))).resolves.toBeUndefined();
    await expect(assertPdf(new Blob([]))).rejects.toEqual(code('empty'));
    await expect(assertPdf(new Blob([' '.repeat(1024), '%PDF-1.7']))).rejects.toEqual(code('not-pdf'));
  });

  it('needs room for the file and a margin, and accepts an unknown quota', async () => {
    const estimate = vi.fn<() => Promise<StorageEstimate>>();
    vi.stubGlobal('navigator', { storage: { estimate } });
    estimate.mockResolvedValue({ quota: 100_000_000, usage: 50_000_000 });
    await expect(assertSpace(30_000_000)).resolves.toBeUndefined();
    await expect(assertSpace(49_000_000)).rejects.toEqual(code('quota'));
    estimate.mockResolvedValue({});
    await expect(assertSpace(49_000_000)).resolves.toBeUndefined();
  });
});

it('treats a silent journal entry as abandoned only after two minutes', () => {
  expect(looksAbandoned(0, 119_000)).toBe(false);
  expect(looksAbandoned(0, 121_000)).toBe(true);
});

it('formats sizes and counts for people', () => {
  expect([0, 999, 1000, 1_310, 251_982_837, 999_999, 10_737_418_240].map(formatBytes))
    .toEqual(['0 bytes', '999 bytes', '1 KB', '1.3 KB', '252 MB', '1 MB', '11 GB']);
  expect([plural(1, 'page'), plural(1000, 'page')]).toEqual(['1 page', '1,000 pages']);
});
