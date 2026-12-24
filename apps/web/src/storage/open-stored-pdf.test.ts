import { beforeEach, expect, it, vi } from 'vitest';
import type { FileStore } from './file-store';
import type { StoredBook } from './journal';

const { getDocument, onDataRange, book, store } = vi.hoisted(() => ({
  getDocument: vi.fn<(options: Record<string, unknown>) => object>(() => ({})),
  onDataRange: vi.fn(),
  book: { fileId: 'file', store: 'opfs', size: 100 },
  store: { stat: vi.fn<FileStore['stat']>(), read: vi.fn<FileStore['read']>() },
}));
vi.mock('pdfjs-dist', () => ({
  getDocument,
  GlobalWorkerOptions: {},
  PDFDataRangeTransport: class { onDataRange = onDataRange; },
}));
vi.mock('./journal', () => ({ getBook: async () => book as StoredBook, setPageCount: vi.fn() }));
vi.mock('./stores', () => ({ stores: { opfs: store } }));

import { openPdf } from '../pdf-source';
import { openStoredPdf } from './open-stored-pdf';

type Transport = { requestDataRange(begin: number, end: number): void; abort(): void };

async function transport(options?: Parameters<typeof openStoredPdf>[1]) {
  await openStoredPdf('book', options);
  return getDocument.mock.lastCall?.[0].range as Transport;
}

beforeEach(() => {
  vi.clearAllMocks();
  store.stat.mockResolvedValue({ size: 100 });
});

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
