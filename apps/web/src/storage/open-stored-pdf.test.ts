import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FileStore } from './file-store';
import type { StoredBook } from './journal';

const { getDocument, onDataRange, terminate, setProblem, book, store } = vi.hoisted(() => ({
  getDocument: vi.fn<(options: Record<string, unknown>) => object>(),
  terminate: vi.fn(),
  setProblem: vi.fn(async () => undefined),
  onDataRange: vi.fn(),
  book: { fileId: 'file', store: 'opfs', size: 100 },
  store: { stat: vi.fn<FileStore['stat']>(), read: vi.fn<FileStore['read']>() },
}));
vi.mock('pdfjs-dist', () => ({
  getDocument,
  GlobalWorkerOptions: {},
  PDFWorker: class { promise = Promise.resolve(); destroy = terminate; },
  PDFDataRangeTransport: class { onDataRange = onDataRange; },
}));
vi.mock('./journal', () => ({ getBook: async () => book as StoredBook, setPageCount: vi.fn(), setProblem }));
vi.mock('./stores', () => ({ stores: { opfs: store } }));

import { openPdf } from '../pdf-source';
import { countPages, openStoredPdf } from './open-stored-pdf';

type Transport = { requestDataRange(begin: number, end: number): void; abort(): void };

async function transport(options?: Parameters<typeof openStoredPdf>[1]) {
  await openStoredPdf('book', options);
  return getDocument.mock.lastCall?.[0].range as Transport;
}

beforeEach(() => {
  vi.clearAllMocks();
  store.stat.mockResolvedValue({ size: 100 });
  const never = new Promise<never>(() => undefined);
  // PDF.js behaves like this while its worker searches a damaged file.
  getDocument.mockReturnValue({ promise: never, destroy: () => never });
});

afterEach(() => vi.useRealTimers());

it('uses the same security options as openPdf and never fetches the whole file', async () => {
  openPdf(new Uint8Array(1));
  const security = { ...getDocument.mock.lastCall?.[0] };
  delete security.data;
  expect(Object.keys(security).length).toBeGreaterThan(0);
  await openStoredPdf('book');
  expect(getDocument.mock.lastCall?.[0]).toMatchObject({ ...security, disableAutoFetch: true, disableStream: true });
  expect(getDocument.mock.lastCall?.[0]).not.toHaveProperty('data');
});

it('refuses a missing or resized file before PDF.js starts', async () => {
  store.stat.mockResolvedValueOnce(undefined);
  await expect(openStoredPdf('book')).rejects.toMatchObject({ code: 'missing' });
  store.stat.mockResolvedValueOnce({ size: 99 });
  await expect(openStoredPdf('book')).rejects.toMatchObject({ code: 'damaged' });
  expect(getDocument).not.toHaveBeenCalled();
});

it('passes on read failures and ignores results after closing', async () => {
  const onReadError = vi.fn();
  const range = await transport({ onReadError });
  store.read.mockRejectedValueOnce(new DOMException('', 'NotFoundError'));
  range.requestDataRange(0, 64);
  await vi.waitFor(() => expect(onReadError).toHaveBeenCalledWith(expect.objectContaining({ code: 'missing' })));
  expect(onDataRange).toHaveBeenCalledExactlyOnceWith(0, expect.objectContaining({ byteLength: 1 }));

  range.abort();
  store.read.mockResolvedValueOnce(new Uint8Array(64));
  range.requestDataRange(0, 64);
  await Promise.resolve();
  expect(onDataRange).toHaveBeenCalledTimes(1);
});

it('does not blame the PDF when the stored file cannot be read', async () => {
  store.read.mockRejectedValueOnce(new DOMException('', 'NotReadableError'));
  const counting = expect(countPages('book', new AbortController().signal)).rejects.toMatchObject({ code: 'io' });
  await vi.waitFor(() => expect(getDocument).toHaveBeenCalled());
  (getDocument.mock.lastCall?.[0].range as Transport).requestDataRange(0, 64);
  await counting;
  expect(setProblem).not.toHaveBeenCalled();
});

it('stops counting at once when cancelled, and ends a worker that does not answer', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const counting = expect(countPages('book', controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
  await vi.waitFor(() => expect(getDocument).toHaveBeenCalled());
  controller.abort();
  await counting;
  await vi.advanceTimersByTimeAsync(1000);
  expect(terminate).toHaveBeenCalledOnce();
  expect(setProblem).not.toHaveBeenCalled();
});

it('gives up counting after a time limit and remembers why', async () => {
  vi.useFakeTimers();
  const counting = expect(countPages('book', new AbortController().signal)).rejects.toMatchObject({ code: 'slow' });
  await vi.advanceTimersByTimeAsync(30_000);
  await counting;
  expect(setProblem).toHaveBeenCalledExactlyOnceWith('book', 'file', 'slow');
  await vi.advanceTimersByTimeAsync(1000);
  expect(terminate).toHaveBeenCalledOnce();
});
