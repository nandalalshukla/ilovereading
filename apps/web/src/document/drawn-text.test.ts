import { describe, expect, test } from 'vitest';
import { joinAccents, partUnseen } from './drawn-text.ts';
import type { DrawnRun } from './drawn-text.ts';
import type { Glyph } from './read-operators.ts';

type Letter = { text: string; x: number; y?: number; wide?: number } & Partial<Pick<Glyph, 'visible' | 'clipped'>>;

/** One run per call, ten points high, with the glyphs in the order in which the file draws them. */
function draw(...letters: Letter[]): DrawnRun {
  const drawn = letters.map(({ text, x, y = 0, wide = 5, visible = true, clipped = false }, order): Glyph =>
    ({ text, from: [x, y], to: [x + wide, y], size: 10, visible, clipped, font: 'f1', drawnAs: text, code: 0, order }));
  return {
    run: { text: letters.map(({ text }) => text).join(''), bbox: [0, 0, 0.1, 0.1], origin: 'digital', fontSize: 0.02 },
    drawn: drawn.flatMap((glyph) => Array.from({ length: glyph.text.length }, () => glyph)),
  };
}
const spell = (text: string, options: Partial<Letter> = {}) => draw(...[...text].map((letter, index) => ({ text: letter, x: index * 5, ...options })));
const textOf = (runs: DrawnRun[]) => runs.map(({ run }) => run.text);
const join = (...runs: DrawnRun[]) => {
  const { runs: joined, uncertain } = joinAccents(runs, runs.flatMap(({ drawn }) => [...new Set(drawn)] as Glyph[]));
  return [textOf(joined).join('|'), uncertain];
};

describe('text that does not show', () => {
  test('text outside the clip is set aside', () => {
    const { seen, unseen } = partUnseen([spell('Over the mountains'), spell('Figure', { clipped: true })], []);
    expect([textOf(seen), textOf(unseen)]).toEqual([['Over the mountains'], ['Figure']]);
  });

  test('so is unpainted text on a page of painted text', () => {
    expect(textOf(partUnseen([spell('Over the mountains'), spell('figure.eps', { visible: false })], []).unseen)).toEqual(['figure.eps']);
  });

  test('the words behind a scan are kept', () => {
    const words = spell('Recognized words', { visible: false, y: 10 });
    expect(partUnseen([words], []).unseen).toEqual([]);
    expect(partUnseen([spell('Added by the library, over several lines'), words], [[-1, 5, 200, 20]]).unseen).toEqual([]);
  });

  test('a page without any visible text is kept as it is', () => {
    expect(textOf(partUnseen([spell('All of it', { clipped: true })], []).seen)).toEqual(['All of it']);
  });
});

describe('accents drawn apart from their letter', () => {
  test('a slash strikes out the sign after it, also in another run', () => {
    expect(join(draw({ text: 'p', x: 0 }, { text: '\u0338', x: 8, wide: 0 }, { text: '=', x: 8 }, { text: '3', x: 16 }))).toEqual(['p=\u03383', false]);
    expect(join(draw({ text: '\u0338', x: 8, wide: 0 }), draw({ text: '=', x: 8 }))).toEqual(['=\u0338', false]);
  });

  test('a slash without a sign is reported', () => {
    expect(join(draw({ text: '\u0338', x: 8, wide: 0 }), draw({ text: '=', x: 30 }))[1]).toBe(true);
  });

  test('a tilde above a letter belongs to it', () => {
    expect(join(draw({ text: '˜', x: 5.2, y: 2 }, { text: 'X', x: 5 }, { text: '=', x: 12 }))).toEqual(['X\u0303=', false]);
  });

  test('also when it comes in a run of its own', () => {
    expect(join(draw({ text: 'X', x: 5 }, { text: '=', x: 12 }), draw({ text: '˜', x: 5.2, y: 2 }))).toEqual(['X\u0303=', false]);
  });

  test('an i without a dot gets a whole letter back', () => {
    expect(join(draw({ text: '´', x: 0 }, { text: 'ı', x: 0 }))).toEqual(['i\u0301', false]);
  });

  test('a mark with room of its own stays where it is', () => {
    expect(join(spell('/˜anna'))).toEqual(['/˜anna', false]);
    expect(join(spell('30˚ west'))).toEqual(['30˚ west', false]);
  });

  test('a mark over several letters is reported', () => {
    expect(join(draw({ text: 'A', x: 0 }, { text: 'B', x: 5 }, { text: '˜', x: 0, y: 3, wide: 10 }))[1]).toBe(true);
  });
});
