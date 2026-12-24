import { deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { isCompleteFlate } from './flate-check.ts';
import { isDamagedCopy } from './page-damage.ts';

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

/** Laid out like the one-page file that PDF.js writes. */
function copyOf(contents: string, streams: [dictionary: string, data: Uint8Array][]) {
  return Buffer.concat([
    Buffer.from(`%PDF-1.7\n%\u00FA\u00DE\n1 0 obj\n<< /Type /Catalog>>\nendobj\n4 0 obj\n<< /Type /Page ${contents} /Rotate 0>>\nendobj\n`, 'latin1'),
    ...streams.flatMap(([dictionary, data], index) => [
      Buffer.from(`${5 + index} 0 obj\n<< ${dictionary}/Length ${data.length}>> stream\n`), data, Buffer.from('\nendstream\nendobj\n'),
    ]),
  ]);
}

const flate = '/Filter /FlateDecode ';
const nothing = Buffer.alloc(0);

describe('copies of one page', () => {
  test('blank pages are not damaged', () => {
    expect(isDamagedCopy(copyOf('', []), true)).toBe(false);
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [['', nothing]]), true)).toBe(false);
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [[flate, deflateSync(nothing)]]), true)).toBe(false);
    expect(isDamagedCopy(copyOf('/Contents [5 0 R 6 0 R]', [[flate, deflateSync(Buffer.from('q Q'))], ['', nothing]]), true)).toBe(false);
  });

  test('blank pages with content that cannot be decoded are', () => {
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [[flate, nothing]]), true)).toBe(true);
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [['/Filter /LZWDecode ', Buffer.from('garbage')]]), true)).toBe(true);
    expect(isDamagedCopy(copyOf('/Contents 9 0 R', []), true)).toBe(true);
  });

  test('a cut stream is found on a page with text', () => {
    const data = deflateSync(text);
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [[flate, data]]), false)).toBe(false);
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [[flate, data.subarray(0, 200)]]), false)).toBe(true);
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [['', text], [`/Subtype /Form ${flate}`, data.subarray(0, 200)]]), false)).toBe(true);
  });

  test('encrypted and unexpected files are not judged', () => {
    const scrambled = deflateSync(text).fill(7, 0, 100);
    expect(isDamagedCopy(copyOf('/Contents 5 0 R', [[flate, scrambled], ['/Type /XRef /Encrypt 10 0 R ', nothing]]), false)).toBe(false);
    expect(isDamagedCopy(Buffer.from('not a PDF'), true)).toBe(false);
  });
});
