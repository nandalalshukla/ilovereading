import { describe, expect, it } from 'vitest';
import type { TextRun } from '../document/model';
import { mergeRuns } from './merge-runs';

const line = (text: string, row: number, extra: Partial<TextRun> = {}): TextRun => ({
  text, origin: 'digital', fontSize: 0.02, bbox: [0.1, row * 0.03, 0.1 + text.length * 0.01, row * 0.03 + 0.02], ...extra,
});

/** Splits text into OCR words placed where `line` puts the same characters, with a little drift. */
function words(text: string, row: number, confidence = 95): TextRun[] {
  let column = 0;
  return text.split(' ').map((word) => {
    const x = 0.101 + column * 0.01;
    column += word.length + 1;
    return {
      text: word, origin: 'ocr', confidence, fontSize: 0.018,
      bbox: [x, row * 0.03 + 0.004, x + word.length * 0.01, row * 0.03 + 0.019],
    };
  });
}

const merge = (digital: TextRun[], ocr: TextRun[]) => {
  const result = mergeRuns(digital, ocr, 80);
  // Nothing may leave without a record.
  expect(result.runs.length + result.dropped.length).toBe(digital.length + ocr.length);
  return {
    texts: result.runs.map(({ text }) => text),
    dropped: result.dropped.map(({ run, reason }) => `${run.text}: ${reason}`),
    layer: result.digitalLayer,
  };
};

describe('mergeRuns', () => {
  it('drops repeated words and keeps the caption that only exists as pixels', () => {
    expect(merge([line('The station is open.', 1)], [...words('The station is open.', 1), ...words('Platform two', 6)]))
      .toEqual({
        texts: ['The station is open.', 'Platform', 'two'],
        dropped: ['The', 'station', 'is', 'open.'].map((word) => `${word}: duplicate-of-digital`),
        layer: 'confirmed',
      });
  });

  it('matches one word split over several digital runs, and ligatures', () => {
    const digital = [
      line('W', 1),
      line('aﬄe', 1, { bbox: [0.11, 0.03, 0.16, 0.05] }),
      line('shop', 1, { bbox: [0.17, 0.03, 0.21, 0.05] }),
    ];
    expect(merge(digital, words('Waffle shop', 1)).texts).toEqual(['W', 'aﬄe', 'shop']);
  });

  it('keeps good digital text where a single OCR word disagrees', () => {
    const result = merge(
      [line('The bridge is clear today', 1), line('mill', 2)],
      [...words('The bridge is clear today', 1), ...words('rnlll', 2)],
    );
    expect(result.texts).toEqual(['The bridge is clear today', 'mill']);
    expect(result.dropped).toContain('rnlll: disagrees-with-digital');
  });

  it('replaces characters from a broken font mapping', () => {
    expect(merge([line('\uE012\uE013\uE014 \uE015\uE016', 1), line('Readable line here', 2)], [
      ...words('Two mi', 1), ...words('Readable line here', 2),
    ])).toMatchObject({ texts: ['Readable line here', 'Two', 'mi'], layer: 'confirmed' });
  });

  it('replaces a hidden layer that contradicts confident OCR of the visible page', () => {
    const digital = [line('Uif sjwfs jt dbmn upebz', 1), line('boe uif csjehf jt pqfo', 2)];
    const ocr = [...words('The river is calm today', 1), ...words('and the bridge is open', 2)];
    const result = merge(digital, ocr);
    expect(result.layer).toBe('contradicted');
    expect(result.texts.join(' ')).toBe('The river is calm today and the bridge is open');
    expect(result.dropped).toEqual(digital.map(({ text }) => `${text}: replaced-by-ocr`));
  });

  it('keeps readable digital text when the contradicting OCR is itself uncertain', () => {
    const digital = [line('The river is calm today', 1), line('and the bridge is open', 2)];
    const result = merge(digital, [...words('Tfl zzvxr kz cqlw tqkxj', 1, 41), ...words('qnk wbx hrlqgx jz qpxn', 2, 38)]);
    expect(result.layer).toBe('unchecked');
    expect(result.texts).toEqual(digital.map(({ text }) => text));
  });

  it('keeps digital text that OCR did not see', () => {
    expect(merge([line('White text on a photo', 1)], words('Below the photo', 5)))
      .toEqual({ texts: ['White text on a photo', 'Below', 'the', 'photo'], dropped: [], layer: 'unchecked' });
  });

  it('does not match a page-wide watermark with the words under it', () => {
    const watermark = line('DRAFT', 1, { bbox: [0, 0, 1, 1], fontSize: 0.3 });
    expect(merge([watermark], words('The river is calm', 4)))
      .toMatchObject({ texts: ['DRAFT', 'The', 'river', 'is', 'calm'], dropped: [] });
  });

  it('passes through blank runs and pages with one kind of text', () => {
    expect(merge([line(' ', 1)], words('The river', 1))).toMatchObject({ texts: [' ', 'The', 'river'], layer: 'absent' });
    expect(merge([line('The river', 1)], [])).toMatchObject({ texts: ['The river'], layer: 'unchecked' });
    expect(merge([], [])).toEqual({ texts: [], dropped: [], layer: 'absent' });
  });
});
