import { describe, expect, it } from 'vitest';
import type { Locator, ReflowDocument } from '../document/model';
import { createLocator, createPosition, resolveLocator, snapToGrapheme, sourceBoxes, sourcePageAt, wordRanges } from './locator';
import { sampleDocument } from './test-support';

const book = sampleDocument([
  { id: 'title', type: 'heading', text: 'The Harbour' },
  { id: 'one', text: 'The rain came early that year. Mira closed the shutters and waited.' },
  { id: 'figure', region: true },
  { id: 'two', text: 'Nobody spoke. The rain came early that year, they said later.' },
]);

function locate(document: ReflowDocument, blockId: string, words: string): Locator {
  const block = document.blocks.find(({ id }) => id === blockId);
  if (!block || block.type === 'region') throw new Error('No such text block');
  const start = block.text.indexOf(words);
  const locator = createLocator(document, [{ blockId, start, end: start + words.length }]);
  if (!locator) throw new Error('Not located');
  return locator;
}

describe('grapheme boundaries', () => {
  const text = 'a👩‍👩‍👧e\u0301z';
  it('never cuts a surrogate pair, a joined emoji or a combining accent', () => {
    expect(snapToGrapheme(text, 2, 'back')).toBe(1);
    expect(snapToGrapheme(text, 2, 'forward')).toBe(9);
    expect(snapToGrapheme(text, 10, 'back')).toBe(9);
    expect(snapToGrapheme(text, 10, 'forward')).toBe(11);
    expect(snapToGrapheme(text, 1, 'back')).toBe(1);
    expect(snapToGrapheme(text, 99, 'forward')).toBe(text.length);
  });

  it('widens a range that starts or ends inside one', () => {
    const document = sampleDocument([{ id: 'a', text }]);
    const locator = createLocator(document, [{ blockId: 'a', start: 3, end: 10 }]);
    expect(locator?.ranges).toEqual([{ blockId: 'a', start: 1, end: 11 }]);
    expect(locator?.quote.exact).toBe('👩‍👩‍👧e\u0301');
  });

  it('keeps context whole and still verifies when an emoji sits at its limit', () => {
    const document = sampleDocument([{ id: 'a', text: `${'👩‍👩‍👧'.repeat(12)}word${'👩‍👩‍👧'.repeat(12)}` }]);
    const locator = locate(document, 'a', 'word');
    expect(locator.quote.prefix.startsWith('👩‍👩‍👧')).toBe(true);
    expect(locator.quote.suffix.endsWith('👩‍👩‍👧')).toBe(true);
    expect(resolveLocator(document, locator).status).toBe('verified');
  });
});

describe('creating locators', () => {
  it('records the quote with context from neighbouring blocks', () => {
    const { quote } = locate(book, 'one', 'The rain');
    expect(quote).toEqual({ exact: 'The rain', prefix: 'The Harbour\n', suffix: ' came early that year. Mira clos' });
  });

  it('trims white space and refuses an empty selection', () => {
    expect(createLocator(book, [{ blockId: 'one', start: 3, end: 9 }])?.quote.exact).toBe('rain');
    expect(createLocator(book, [{ blockId: 'one', start: 3, end: 4 }])).toBeNull();
    expect(createLocator(book, [])).toBeNull();
    expect(createLocator(book, [{ blockId: 'missing', start: 0, end: 4 }])).toBeNull();
  });

  it('joins the two halves of a paragraph that was cut by a page', () => {
    const locator = createLocator(book, [{ blockId: 'one', start: 0, end: 8 }, { blockId: 'one', start: 9, end: 13 }]);
    expect(locator?.ranges).toEqual([{ blockId: 'one', start: 0, end: 13 }]);
  });

  it('spans blocks, across a picture, and refuses ranges with a gap', () => {
    const text = 'The rain came early that year. Mira closed the shutters and waited.';
    const locator = createLocator(book, [
      { blockId: 'one', start: text.indexOf('waited'), end: text.length }, { blockId: 'two', start: 0, end: 6 },
    ]);
    expect(locator?.quote.exact).toBe('waited.\nNobody');
    expect(resolveLocator(book, locator!)).toEqual({ status: 'verified', ranges: locator!.ranges });
    expect(createLocator(book, [{ blockId: 'one', start: 0, end: 3 }, { blockId: 'two', start: 0, end: 6 }])).toBeNull();
    expect(createLocator(book, [{ blockId: 'two', start: 0, end: 6 }, { blockId: 'one', start: 0, end: text.length }])).toBeNull();
  });
});

describe('source boxes', () => {
  it('uses whole spans, estimates part of a line and keeps pages apart', () => {
    const document = sampleDocument([{ id: 'a', text: 'one two three four' }]);
    document.blocks[0]!.sources = [
      { pageIndex: 0, bbox: [0.1, 0.9, 0.9, 0.92], start: 0, end: 8 },
      { pageIndex: 1, bbox: [0.1, 0.1, 0.9, 0.12], start: 8, end: 18 },
    ];
    const boxes = sourceBoxes(document, [{ blockId: 'a', start: 4, end: 18 }]);
    expect(boxes.map(({ pageIndex }) => pageIndex)).toEqual([0, 1]);
    expect(boxes[1]?.boxes).toEqual([[0.1, 0.1, 0.9, 0.12]]);
    const [left, , right] = boxes[0]!.boxes[0]!;
    expect(left).toBeGreaterThan(0.4);
    expect(left).toBeLessThan(0.6);
    expect(right).toBeCloseTo(0.9);
    const throughLineStart = sourceBoxes(document, [{ blockId: 'a', start: 4, end: 13 }])[1]!.boxes[0]!;
    expect(throughLineStart[0]).toBeCloseTo(0.1);
    expect(sourcePageAt(document.blocks[0]!, 7)).toBe(0);
    expect(sourcePageAt(document.blocks[0]!, 8)).toBe(1);
  });

  it('keeps the whole run when text does not advance left to right', () => {
    const document = sampleDocument([{ id: 'a', text: 'turned sideways' }]);
    document.blocks[0]!.sources = [{ pageIndex: 0, bbox: [0.1, 0.1, 0.12, 0.8], start: 0, end: 15 }];
    expect(sourceBoxes(document, [{ blockId: 'a', start: 0, end: 6 }])[0]?.boxes).toEqual([[0.1, 0.1, 0.12, 0.8]]);
  });
});

describe('resolving locators', () => {
  it('verifies the quote in the same document', () => {
    const locator = locate(book, 'two', 'The rain came early');
    expect(resolveLocator(book, locator)).toEqual({ status: 'verified', ranges: locator.ranges });
  });

  it('follows text that moved to another block and offset', () => {
    const locator = locate(book, 'two', 'The rain came early');
    const edited = sampleDocument([
      { id: 'title', type: 'heading', text: 'The Harbour' },
      { id: 'new', text: 'A new opening paragraph.' },
      { id: 'one', text: 'The rain came early that year. Mira closed the shutters and waited.' },
      { id: 'other', text: 'Then it was late. Nobody spoke. The rain came early that year, they said later.' },
    ], 'revision-2');
    expect(resolveLocator(edited, locator)).toEqual({
      status: 'moved', ranges: [{ blockId: 'other', start: 32, end: 51 }],
    });
  });

  it('does not trust a matching offset whose surroundings changed', () => {
    const locator = locate(book, 'one', 'The rain came early');
    const edited = sampleDocument([
      { id: 'one', text: 'The rain came early but nobody in this other sentence cared.' },
    ], 'revision-2');
    expect(resolveLocator(edited, locator)).toEqual({ status: 'unresolved' });
  });

  it('refuses to choose between equal matches', () => {
    const phrase = 'word word word word word word word word word word word word word word word word word word word';
    const document = sampleDocument([{ id: 'a', text: phrase }]);
    const locator = createLocator(document, [{ blockId: 'a', start: 45, end: 49 }])!;
    expect(resolveLocator(document, locator).status).toBe('verified');
    const shifted = sampleDocument([{ id: 'b', text: phrase }], 'revision-2');
    expect(resolveLocator(shifted, locator)).toEqual({ status: 'unresolved' });
  });

  it('reports removed text and damaged ranges as unresolved', () => {
    const locator = locate(book, 'one', 'shutters');
    expect(resolveLocator(sampleDocument([{ id: 'one', text: 'Something else entirely.' }]), locator)).toEqual({ status: 'unresolved' });
    const damaged: Locator = { ...locator, ranges: [{ blockId: 'one', start: 0, end: 8 }] };
    expect(resolveLocator(book, damaged)).toEqual({ status: 'moved', ranges: locator.ranges });
    expect(resolveLocator(book, { ...locator, ranges: [] })).toEqual({ status: 'moved', ranges: locator.ranges });
  });
});

describe('reading position', () => {
  it('anchors to the first words, or to a picture by its place on the source page', () => {
    const position = createPosition(book, 'two', 14)!;
    expect(position.quote.exact.startsWith('The rain came early')).toBe(true);
    const picture = createPosition(book, 'figure', 0)!;
    expect(resolveLocator(book, picture)).toEqual({ status: 'verified', ranges: [{ blockId: 'figure', start: 0, end: 0 }] });
    const renamed = { ...book, blocks: book.blocks.map((block) => (block.id === 'figure' ? { ...block, id: 'figure-b' } : block)) };
    expect(resolveLocator(renamed, picture)).toEqual({ status: 'moved', ranges: [{ blockId: 'figure-b', start: 0, end: 0 }] });
    expect(createPosition(book, 'missing', 0)).toBeNull();
  });
});

it('finds words for keyboard selection without punctuation', () => {
  expect(wordRanges('Stop, he said.', 0, 14)).toEqual([{ start: 0, end: 4 }, { start: 6, end: 8 }, { start: 9, end: 13 }]);
});
