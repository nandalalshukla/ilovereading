import { randomBytes } from 'node:crypto';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';
import { isCompleteFlate } from './flate-check.ts';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { SourcePage } from './model.ts';
import { DamageCheck, judgeCopy } from './page-damage.ts';

const text = Buffer.from(Array.from({ length: 300 }, (_, line) => `BT /F1 12 Tf 72 ${780 - line} Td (Line ${(line * 7919) % 997}) Tj ET`).join('\n'));

describe('compressed data', () => {
  test.each([0, 1, 6, 9])('level %i is followed to its end', (level) => {
    expect(isCompleteFlate(deflateSync(text, { level }))).toBe(true);
    expect(isCompleteFlate(deflateSync(text.subarray(0, 20), { level }))).toBe(true);
    expect(isCompleteFlate(deflateSync(Buffer.alloc(0), { level }))).toBe(true);
  });

  test('data that is cut off or was never compressed is found', () => {
    const data = deflateSync(text);
    for (const share of [0.1, 0.5, 0.9]) expect(isCompleteFlate(data.subarray(0, Math.floor(data.length * share)))).toBe(false);
    expect(isCompleteFlate(Buffer.from('garbagegarbage'))).toBe(false);
  });

  test('missing checksums, bytes after the end and unmarked last blocks are common and fine', () => {
    const data = deflateSync(text);
    expect(isCompleteFlate(data.subarray(0, -4))).toBe(true);
    expect(isCompleteFlate(Buffer.concat([data, Buffer.from('\r\n')]))).toBe(true);
    const flushed = deflateRawSync(text, { finishFlush: 2 });
    expect(isCompleteFlate(Buffer.concat([Buffer.from([0x78, 0x9c]), flushed]))).toBe(true);
  });
});

type Stream = [dictionary: string, data: Uint8Array];

/** Laid out like the file that PDF.js writes. Object 4 is the page and streams follow from 5. */
function copyOf(contents: string, streams: Stream[], pages: string[] = []) {
  const first = 5 + streams.length;
  return Buffer.concat([
    Buffer.from(`%PDF-1.7\n%\u00FA\u00DE\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R>>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [4 0 R ${
      pages.map((_, index) => `${first + index} 0 R`).join(' ')}]>>\nendobj\n4 0 obj\n<< /Type /Page ${contents} /Parent 2 0 R /Rotate 0>>\nendobj\n`, 'latin1'),
    ...streams.flatMap(([dictionary, data], index) => [
      Buffer.from(`${5 + index} 0 obj\n<< ${dictionary}/Length ${data.length}>> stream\n`), data, Buffer.from('\nendstream\nendobj\n'),
    ]),
    ...pages.map((page, index) => Buffer.from(`${first + index} 0 obj\n<< /Type /Page ${page} /Parent 2 0 R>>\nendobj\n`)),
  ]);
}

const flate = '/Filter /FlateDecode ';
const nothing = Buffer.alloc(0);
const sound = { damaged: false, damagedIfBlank: false, oversized: false, checked: true };
const judge = async (...args: Parameters<typeof copyOf>) => (await judgeCopy(copyOf(...args)))![0];

describe('copies of pages', () => {
  test('blank pages are not damaged', async () => {
    expect(await judge('', [])).toEqual(sound);
    expect(await judge('/Contents 5 0 R', [['', nothing]])).toEqual(sound);
    expect(await judge('/Contents 5 0 R', [[flate, deflateSync(nothing)]])).toEqual(sound);
    expect(await judge('/Contents [5 0 R 6 0 R]', [[flate, deflateSync(Buffer.from('q Q'))], ['', nothing]])).toEqual(sound);
  });

  test('blank pages with content that cannot be decoded are', async () => {
    expect(await judge('/Contents 5 0 R', [[flate, nothing]])).toEqual({ ...sound, damagedIfBlank: true });
    expect(await judge('/Contents 5 0 R', [['/Filter /LZWDecode ', Buffer.from('garbage')]])).toEqual({ ...sound, damagedIfBlank: true });
    expect(await judge('/Contents 9 0 R', [])).toEqual({ ...sound, damagedIfBlank: true });
  });

  test('a cut stream is found, also in a form', async () => {
    const data = deflateSync(text);
    expect(await judge('/Contents 5 0 R', [[flate, data]])).toEqual(sound);
    expect(await judge('/Contents 5 0 R', [[flate, data.subarray(0, 200)]])).toEqual({ ...sound, damaged: true });
    expect(await judge('/Contents 5 0 R /Resources << /XObject << /F 6 0 R>>>>', [['', text], [`/Subtype /Form ${flate}`, data.subarray(0, 200)]]))
      .toEqual({ ...sound, damaged: true });
  });

  test('large drawings that end without a checksum are complete', async () => {
    const large = deflateSync(Buffer.from(Array.from({ length: 40_000 }, (_, index) => `${(index * 7919) % 99_991} 0 l`).join('\n')));
    expect(large.length).toBeGreaterThan(20_000);
    expect(await judge('/Contents 5 0 R', [[flate, large.subarray(0, -4)]])).toEqual(sound);
    expect(await judge('/Contents 5 0 R', [[flate, large.subarray(0, -400)]])).toEqual({ ...sound, damaged: true });
  });

  const picture = (dictionary: string, data: Uint8Array): Parameters<typeof copyOf> =>
    ['/Resources << /XObject << /P 5 0 R>>>>', [[`/Subtype /Image /BitsPerComponent 8 ${dictionary}`, data]]];

  test('pictures that are cut off or too large are found', async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(9000, 7), Buffer.from([0xff, 0xd9, 0x0a])]);
    const pixels = deflateSync(Buffer.from(Array.from({ length: 10_000 }, (_, index) => (index * 7919) % 251)));
    expect(await judge(...picture('/Width 100 /Height 100 /Filter /DCTDecode ', jpeg))).toEqual(sound);
    expect(await judge(...picture('/Width 100 /Height 100 /Filter /DCTDecode ', jpeg.subarray(0, 5000)))).toEqual({ ...sound, damaged: true });
    expect(await judge(...picture(`/Width 100 /Height 100 ${flate}`, pixels))).toEqual(sound);
    expect(await judge(...picture(`/Width 100 /Height 100 ${flate}`, pixels.subarray(0, -4)))).toEqual(sound);
    expect(await judge(...picture(`/Width 100 /Height 100 ${flate}`, pixels.subarray(0, pixels.length / 2)))).toEqual({ ...sound, damaged: true });
    expect(await judge(...picture(`/Width 9000 /Height 9000 ${flate}`, pixels))).toMatchObject({ oversized: true });
  });

  test('each page is judged by what it draws with, not by a page it links to', async () => {
    const data = deflateSync(text);
    const copy = copyOf('/Contents 5 0 R /Annots [<< /Dest 7 0 R>>]', [[flate, data], [flate, data.subarray(0, 200)]], ['/Contents 6 0 R']);
    expect(await judgeCopy(copy)).toEqual([sound, { ...sound, damaged: true }]);
  });

  test('a drawing too large to follow is reported as unchecked', async () => {
    const huge = deflateSync(randomBytes(4_100_000), { level: 0 });
    expect(await judge('/Contents 5 0 R', [[flate, huge.subarray(0, -4)]])).toEqual({ ...sound, checked: false });
  }, 30_000);

  test('a picture that many pages share is unpacked once', async () => {
    const unpackers = vi.fn();
    const Original = DecompressionStream;
    vi.stubGlobal('DecompressionStream', class extends Original {
      constructor(format: CompressionFormat) {
        super(format);
        unpackers();
      }
    });
    try {
      const uses = '/Resources << /XObject << /P 5 0 R>>>>';
      const logo = deflateSync(Buffer.alloc(10_000));
      expect(await judgeCopy(copyOf(uses, [[`/Subtype /Image /Width 100 /Height 100 /BitsPerComponent 8 ${flate}`, logo]], Array(9).fill(uses)))).toHaveLength(10);
      expect(unpackers).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('encrypted and unexpected files are not judged', async () => {
    const scrambled = deflateSync(text).fill(7, 0, 100);
    expect(await judge('/Contents 5 0 R', [[flate, scrambled], ['/Type /XRef /Encrypt 10 0 R ', nothing]])).toEqual({ ...sound, checked: false });
    expect(await judgeCopy(Buffer.from('1 0 obj\nnot a PDF'))).toBeNull();
  });
});

describe('checking a book', () => {
  const page = (pageIndex: number, runs = 1): SourcePage => ({
    pageIndex, width: 400, height: 600, graphics: [], warnings: [],
    runs: Array.from({ length: runs }, () => ({ text: 'word', bbox: [0, 0, 1, 1], origin: 'digital', fontSize: 0.02 })),
  });
  const data = deflateSync(text);
  /** Page 4 is cut off. */
  const book = (numPages: number, extractPages: (pages: number[]) => Buffer) => {
    const calls: number[][] = [];
    const pdf = {
      numPages,
      extractPages: ([{ includePages }]: [{ includePages: number[] }]) => {
        calls.push(includePages);
        return Promise.resolve().then(() => extractPages(includePages));
      },
    } as unknown as PDFDocumentProxy;
    return { pdf, calls };
  };
  const copyPages = (pages: number[]) => {
    const contents = pages.map((index) => index === 3 ? '/Contents 6 0 R' : '/Contents 5 0 R');
    return copyOf(contents[0]!, [[flate, data], [flate, data.subarray(0, 200)]], contents.slice(1));
  };

  test('pages are copied in groups, and damage after a large page is found', async () => {
    const { pdf, calls } = book(40, copyPages);
    const check = new DamageCheck(pdf);
    const found = [];
    for (let index = 0; index < 40; index += 1) found.push(await check.warningsFor(page(index)));
    expect(found.flatMap((warnings, index) => warnings.map((warning) => [index, warning]))).toEqual([[3, 'page-damaged']]);
    expect(calls.length).toBeLessThan(4);
    expect(calls.flat()).toEqual(Array.from({ length: 40 }, (_, index) => index));
  });

  test('one page that cannot be copied does not hide the others', async () => {
    const { pdf } = book(5, (pages) => {
      if (pages.includes(1)) throw new Error('Broken page.');
      return copyPages(pages);
    });
    const check = new DamageCheck(pdf);
    const found = [];
    for (let index = 0; index < 5; index += 1) found.push(await check.warningsFor(page(index)));
    expect(found).toEqual([[], ['damage-unchecked'], [], ['page-damaged'], []]);
  });

  test('without time left, pages are reported as unchecked and blank ones are still looked at', async () => {
    const { pdf, calls } = book(5, copyPages);
    const check = new DamageCheck(pdf, 0);
    expect(await check.warningsFor(page(3))).toEqual(['damage-unchecked']);
    expect(await check.warningsFor(page(3, 0))).toEqual(['page-damaged']);
    expect(calls).toEqual([[3]]);
  });

  test('checking stops when its time is used up, and says so', async () => {
    const { pdf } = book(40, (pages) => {
      const start = performance.now();
      while (performance.now() - start < 30);
      return copyPages(pages);
    });
    const check = new DamageCheck(pdf, 20);
    expect(await check.warningsFor(page(0))).toEqual([]);
    expect(await check.warningsFor(page(39))).toEqual(['damage-unchecked']);
  });

  test('a page whose drawing PDF.js left out because of its size is reported', async () => {
    const { pdf } = book(1, () => copyOf('/Resources << /XObject << /P 5 0 R>>>>', [[`/Subtype /Image /Width 9000 /Height 9000 ${flate}`, data]]));
    expect(await new DamageCheck(pdf).warningsFor(page(0))).toEqual(['graphics-omitted', 'page-damaged']);
  });
});
