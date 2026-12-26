import { describe, expect, test } from 'vitest';
import type { TextRun } from '../document/model';
import { findUnreadInk, wordsThatExplainInk } from './find-ink';
import type { PixelBox } from './find-ink';

const dpi = 200;
const [width, height] = [1000, 1400];
const box = (x0: number, y0: number, x1: number, y1: number): PixelBox => ({ x0, y0, x1, y1 });
const page = box(0, 0, width, height);

function paper(shade: (x: number, y: number) => number = () => 255) {
  return { data: Uint8Array.from({ length: width * height }, (_, i) => shade(i % width, Math.floor(i / width))), width, height };
}

function fill({ data }: { data: Uint8Array }, { x0, y0, x1, y1 }: PixelBox, value = 20) {
  for (let y = y0; y < y1; y += 1) data.fill(value, y * width + x0, y * width + x1);
}

function outline(raster: { data: Uint8Array }, { x0, y0, x1, y1 }: PixelBox) {
  for (const side of [box(x0, y0, x1, y0 + 2), box(x0, y1 - 2, x1, y1), box(x0, y0, x0 + 2, y1), box(x1 - 2, y0, x1, y1)]) fill(raster, side);
}

const find = (raster: ReturnType<typeof paper>, words: PixelBox[] = [], noise = 0) => findUnreadInk(raster, { words, scans: [page], dpi, noise });

function expectNear(found: PixelBox[] | null, expected: PixelBox[]) {
  expect(found).toHaveLength(expected.length);
  for (const [index, wanted] of expected.entries()) {
    for (const side of ['x0', 'y0', 'x1', 'y1'] as const) expect(Math.abs(found![index]![side] - wanted[side])).toBeLessThanOrEqual(16);
  }
}

describe('unread ink', () => {
  test('drawings above and below the text are found, and the words are not', () => {
    const raster = paper();
    const drawings = [box(200, 100, 600, 300), box(300, 1000, 700, 1300)];
    for (const drawing of drawings) outline(raster, drawing);
    const words = [box(100, 600, 240, 624), box(260, 600, 420, 624)];
    for (const word of words) fill(raster, word);
    expectNear(find(raster, words), drawings);
  });

  test('blank, shaded and white-on-black pages without drawings hold nothing', () => {
    expect(find(paper())).toEqual([]);
    expect(find(paper((x) => 240 - Math.round(150 * Math.exp(-x / 200))))).toEqual([]);
    const dark = paper(() => 15);
    const word = box(100, 600, 240, 624);
    fill(dark, word, 240);
    expect(find(dark, [word])).toEqual([]);
  });

  test('grain, dust and rules are not drawings', () => {
    let seed = 5;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    expect(find(paper(() => 210 + Math.round((random() + random() + random() - 1.5) * 30)), [], 15)).toEqual([]);
    const dusty = paper(() => random() < 0.003 ? 60 : 235);
    fill(dusty, box(100, 900, 700, 903));
    expect(find(dusty)).toEqual([]);
  });

  test('a shadow along the edge of the glass is not a drawing', () => {
    const raster = paper();
    fill(raster, box(0, 0, 30, height), 40);
    expect(find(raster)).toEqual([]);
  });

  test('a raster full of loose pieces gives no answer', () => {
    const raster = paper();
    for (let index = 0; index < 60; index += 1) outline(raster, box(40 + (index % 8) * 115, 60 + Math.floor(index / 8) * 160, 90 + (index % 8) * 115, 110 + Math.floor(index / 8) * 160));
    expect(find(raster)).toBeNull();
  });
});

describe('words that explain the ink below them', () => {
  /** Words side by side in one line, with their confidence. */
  const line = (words: readonly (readonly [string, number])[], origin: TextRun['origin'] = 'ocr', top = 0.1): TextRun[] =>
    words.map(([text, confidence], index) => ({
      text, origin, fontSize: 0.02, bbox: [0.05 + index * 0.1, top, 0.13 + index * 0.1, top + 0.02], ...(origin === 'ocr' ? { confidence } : {}),
    }));
  const explained = (runs: readonly TextRun[]) => wordsThatExplainInk(runs, 0.7).map(({ text }) => text);

  test('scribbles and ticked boxes that OCR took for words do not', () => {
    expect(explained(line([['ase', 31], ['Vv', 52]]))).toEqual([]);
    expect(explained(line([['Signed', 95], ['ode', 40]]))).toEqual([]);
    expect(explained(line([['M', 60], ['Yes', 95], ['No', 94]]))).toEqual(['Yes', 'No']);
  });

  test('a doubtful word in a line that was read well does', () => {
    const words = [['The', 96], ['old', 95], ['brldge', 55], ['was', 94], ['closed', 93]] as const;
    expect(explained(line(words))).toEqual(words.map(([text]) => text));
  });

  test('a line does not vouch for a scribble in the next column or line', () => {
    const sure = line([['The', 96], ['old', 95], ['bridge', 95], ['was', 94], ['closed', 93]]);
    const scribble: TextRun = { text: 'ase', origin: 'ocr', confidence: 30, fontSize: 0.02, bbox: [0.8, 0.1, 0.88, 0.12] };
    expect(explained([...sure, scribble])).not.toContain('ase');
    expect(explained([...sure, ...line([['Vv', 30]], 'ocr', 0.14)])).not.toContain('Vv');
  });

  test('digital text always does', () => {
    expect(explained(line([['Total', 0]], 'digital'))).toEqual(['Total']);
  });
});
