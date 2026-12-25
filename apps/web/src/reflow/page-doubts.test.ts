import { describe, expect, it } from 'vitest';
import type { PageWarning, ReflowDocument } from '../document/model';
import { bookFacts } from './book-facts';
import type { PageNotice } from './book-facts';
import { sampleDocument } from './test-support';

type Page = { warnings?: PageWarning[]; scan?: true; picture?: true };

/** One block for each page. */
function book(pages: readonly Page[]): ReflowDocument {
  const document = sampleDocument(pages.map(({ picture }, index) => (
    picture ? { id: `b${index}`, region: true } : { id: `b${index}`, text: `Text of page ${index + 1}.` }
  )));
  document.blocks.forEach((block, pageIndex) => {
    block.sources = [{ ...block.sources[0]!, pageIndex }];
    if (pages[pageIndex]?.scan) block.origin = 'ocr';
    if (block.type === 'region') block.kind = 'page';
  });
  document.coverage = pages.map(({ warnings = [] }, pageIndex) => ({
    pageIndex, warnings, totalRuns: 1, inBlocks: 1, inRegions: 0, excluded: [],
  }));
  return document;
}

const clean: Page = {};
const unordered: Page = { warnings: ['uncertain-order'] };
const said = (notices: ReadonlyMap<number, readonly PageNotice[]>) => (
  [...notices].map(([index, entries]) => [index, ...entries.map(({ pageIndex, text }) => `${pageIndex + 1}: ${text}`)])
);
const before = (document: ReflowDocument) => said(bookFacts(document, new Map()).startNotices);
const after = (document: ReflowDocument) => said(bookFacts(document, new Map()).notices);
const orderOn = (pages: string) => `On PDF ${pages}, the order of the text may be wrong.`;

describe('what may be wrong with a page', () => {
  it('is said before its text, in plain words', () => {
    const wording: [PageWarning, string][] = [
      ['uncertain-order', 'the order of the text may be wrong.'],
      ['possible-garbled-text', 'some characters may be wrong.'],
      ['meaning-marks-lost', 'marks such as fractions, accents or crossed-out words may be missing.'],
      ['low-confidence-ocr', 'the scan was hard to read, so expect mistakes in the text.'],
      ['text-truncated', 'some text could not be read and is missing.'],
      ['ocr-failed', 'text in a picture could not be read and may be missing.'],
      ['ocr-required', 'text in a picture could not be read and may be missing.'],
      ['graphics-unreadable', 'pictures could not be checked and may be missing.'],
      ['damage-unchecked', 'something may be missing, because the page could not be checked for damage.'],
    ];
    for (const [warning, text] of wording) {
      expect(before(book([clean, clean, { warnings: [warning] }, clean]))).toEqual([[2, `3: On PDF page 3, ${text}`]]);
    }
  });

  it('is one notice for a page with many warnings', () => {
    const all: PageWarning[] = ['possible-garbled-text', 'meaning-marks-lost', 'uncertain-order'];
    expect(before(book([clean, { warnings: all }, clean]))).toEqual([[
      1, '2: On PDF page 2, the order of the text may be wrong. Some characters may also be wrong. '
        + 'Marks such as fractions, accents or crossed-out words may also be missing.',
    ]]);
  });

  it('is not said where the page itself is shown, or about what the reader can see', () => {
    expect(before(book([clean, { ...unordered, picture: true }, { warnings: ['prose-in-picture'] }]))).toEqual([]);
    expect(before({ ...book([]), blocks: [] })).toEqual([]);
  });

  it('is said once for pages in a row, and one page without it does not end the row', () => {
    expect(before(book([clean, unordered, unordered, unordered, clean, unordered, clean, clean, unordered, clean]))).toEqual([
      [1, `2: ${orderOn('pages 2–4 and 6')}`], [8, `9: ${orderOn('page 9')}`],
    ]);
    // A page without text cannot end a row either.
    expect(before(book([clean, unordered, { picture: true }, { picture: true }, unordered, clean, clean]))).toEqual([[1, `2: ${orderOn('pages 2 and 5')}`]]);
  });

  it('does not list a long broken row page by page', () => {
    const pages = Array.from({ length: 24 }, (_, index) => (index > 5 && index < 17 && index % 2 === 0 ? unordered : clean));
    expect(before(book(pages))).toEqual([[6, `7: ${orderOn('page 7 and others up to page 17')}`]]);
  });

  it('is said at the start when it goes for the whole book', () => {
    const cover: Page = { picture: true };
    expect(before(book([cover, ...Array<Page>(6).fill(unordered)]))).toEqual([[0, '2: Throughout this book, the order of the text may be wrong.']]);
    expect(before(book([cover, clean, ...Array<Page>(6).fill(unordered)]))).toEqual([[0, '3: On most pages of this book, the order of the text may be wrong.']]);
  });

  it('is said for each kind on its own pages', () => {
    const both: Page = { warnings: ['uncertain-order', 'possible-garbled-text'] };
    const garbled: Page = { warnings: ['possible-garbled-text'] };
    expect(before(book([clean, both, garbled, garbled, clean, clean, clean]))).toEqual([
      [1, `2: ${orderOn('page 2')} On PDF pages 2–4, some characters may be wrong.`],
    ]);
  });
});

describe('text that was read from a scan', () => {
  const scan: Page = { scan: true };
  const poor: Page = { scan: true, warnings: ['low-confidence-ocr'] };

  it('is announced once, and again only where it was hard to read', () => {
    expect(before(book([scan, scan, scan, poor, scan, scan]))).toEqual([
      [0, '1: Throughout this book, the text was read from a scan, so some words may be wrong.'],
      [3, '4: On PDF page 4, the scan was hard to read, so expect mistakes in the text.'],
    ]);
    expect(before(book([clean, clean, scan, clean, clean]))).toEqual([[2, '3: On PDF page 3, the text was read from a scan, so some words may be wrong.']]);
  });

  it('is one notice where the book and its first page both have one', () => {
    expect(before(book([poor, scan, scan, scan, scan]))).toEqual([[
      0, '1: Throughout this book, the text was read from a scan, so some words may be wrong. On PDF page 1, the scan was hard to read, so expect mistakes in the text.',
    ]]);
  });

  it('is not announced twice for the same pages', () => {
    expect(before(book([clean, clean, poor, poor, clean, clean]))).toEqual([[2, '3: On PDF pages 3–4, the scan was hard to read, so expect mistakes in the text.']]);
    expect(before(book([poor, poor, poor, poor]))).toEqual([[0, '1: Throughout this book, the scan was hard to read, so expect mistakes in the text.']]);
  });
});

describe('the place of a notice', () => {
  it('is before the paragraph in which the page starts', () => {
    const document = book([clean, clean, unordered, clean]);
    const [, running] = document.blocks;
    running!.sources = [{ ...running!.sources[0]!, end: 8 }, { ...running!.sources[0]!, pageIndex: 2, start: 8 }];
    expect(before(document)).toEqual([[1, `3: ${orderOn('page 3')}`]]);
  });

  it('never comes between a heading and its text or a picture and its caption', () => {
    const document = sampleDocument([
      { id: 'a', text: 'Text.' }, { id: 'b', type: 'heading', text: 'Title' }, { id: 'c', text: 'Text.' },
      { id: 'd', region: true }, { id: 'e', type: 'caption', text: 'Figure 1' }, { id: 'f', text: 'Text.' },
    ]);
    document.blocks.forEach((block, index) => { block.sources[0]!.pageIndex = [0, 0, 1, 1, 3, 3][index]!; });
    document.coverage = [0, 1, 2, 3].map((pageIndex) => ({
      pageIndex, warnings: pageIndex % 2 === 1 ? ['uncertain-order'] : [], totalRuns: 1, inBlocks: 1, inRegions: 0, excluded: [],
    }));
    document.coverage[3]!.warnings = ['possible-garbled-text'];
    expect(before(document)).toEqual([
      [1, `2: ${orderOn('page 2')}`], [3, '4: On PDF page 4, some characters may be wrong.'],
    ]);
  });

  it('is shared by short pages that start in one paragraph', () => {
    const document = book([clean, clean, unordered, { warnings: ['possible-garbled-text'] }, clean]);
    const [first, second, third, fourth, last] = document.blocks;
    second!.sources = [second!, third!, fourth!].map(({ sources: [span] }, index) => ({ ...span!, start: index * 4, end: index * 4 + 4 }));
    document.blocks = [first!, second!, last!];
    expect(before(document)).toEqual([[1, `3: ${orderOn('page 3')}`, '4: On PDF page 4, some characters may be wrong.']]);
  });
});

describe('a page that also lacks something', () => {
  it('says both in one notice', () => {
    const document = book([clean, { warnings: ['uncertain-order', 'page-damaged', 'graphics-omitted'] }, { warnings: ['page-damaged'] }]);
    expect(before(document)).toEqual([[
      1, `2: ${orderOn('page 2')} PDF page 2 is damaged, so text or pictures may be missing. A picture or drawing on PDF page 2 is only on the original page.`,
    ]]);
    expect(after(document)).toEqual([[2, '3: PDF page 3 is damaged, so text or pictures may be missing here.']]);
  });

  it('is not also said to be unchecked', () => {
    const document = book([clean, { warnings: ['page-damaged', 'graphics-unreadable', 'damage-unchecked'] }, clean]);
    expect(before(document)).toEqual([]);
    expect(after(document)).toHaveLength(1);
  });

  it('keeps a mark at its exact place, unless the page starts with it', () => {
    const withMark = (place: number) => {
      const document = sampleDocument([{ id: 'a', text: 'Text.' }, { id: 'b', text: 'Text.' }, { id: 'c', text: 'Text.' }]);
      const [region] = sampleDocument([{ id: 'r', region: true }]).blocks;
      if (region?.type !== 'region') throw new Error('Expected a picture.');
      region.loss = 'picture';
      document.blocks.splice(place, 0, region);
      document.blocks.forEach((block, index) => { block.sources[0]!.pageIndex = index === 0 ? 0 : 1; });
      document.coverage = [[], ['uncertain-order'] as const].map((warnings, pageIndex) => ({
        pageIndex, warnings: [...warnings], totalRuns: 1, inBlocks: 1, inRegions: 0, excluded: [],
      }));
      return document;
    };
    const missing = 'A picture on PDF page 2 could not be read, so it is missing here.';
    expect([before(withMark(2)), after(withMark(2))]).toEqual([[[1, `2: ${orderOn('page 2')}`]], [[2, `2: ${missing}`]]]);
    expect([before(withMark(1)), after(withMark(1))]).toEqual([[], [[1, `2: ${orderOn('page 2')} ${missing}`]]]);
  });
});
