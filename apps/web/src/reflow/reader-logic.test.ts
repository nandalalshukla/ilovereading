import { describe, expect, it } from 'vitest';
import { isTextBlock } from '../document/model';
import type { InlineRegion } from '../document/model';
import { coverageNotes, formatPages, plainSummary } from './coverage-notes';
import { createLocator, sourcePagesOf } from './locator';
import { placeHighlights } from './session';
import { bookGeometry, defaultSettings } from './settings';
import { cropSize, displayBox, inlineSize } from './source-geometry';
import { sampleDocument } from './test-support';
import { evenLines } from './text-lines';
import { dragCompletes, leafAt, mountedPages, requestTurn, turnDistance } from './turn';

describe('page turns', () => {
  it('starts, reverses and continues turns', () => {
    expect(requestTurn(2, 5, null, 1)).toEqual({ type: 'start', turn: { lower: 2, target: 1 } });
    expect(requestTurn(2, 5, null, -1)).toEqual({ type: 'start', turn: { lower: 1, target: 0 } });
    expect(requestTurn(2, 5, { lower: 2, target: 1 }, -1)).toEqual({ type: 'reverse', target: 0 });
    expect(requestTurn(2, 5, { lower: 1, target: 0 }, 1)).toEqual({ type: 'reverse', target: 1 });
    expect(requestTurn(2, 5, { lower: 2, target: 1 }, 1))
      .toEqual({ type: 'finish-and-start', landed: 3, turn: { lower: 3, target: 1 } });
  });

  it('stops at both covers', () => {
    expect(requestTurn(0, 5, null, -1)).toEqual({ type: 'none' });
    expect(requestTurn(4, 5, null, 1)).toEqual({ type: 'none' });
    expect(requestTurn(3, 5, { lower: 3, target: 1 }, 1)).toEqual({ type: 'none' });
  });

  it('completes a long drag or a flick only', () => {
    expect(dragCompletes(0.4, 0)).toBe(true);
    expect(dragCompletes(0.1, 0.9)).toBe(true);
    expect(dragCompletes(0.1, 0.1)).toBe(false);
    expect(dragCompletes(0.01, 2)).toBe(false);
  });

  it('keeps the raised leaf within the space around the book and its edge under the finger', () => {
    const [width, height, room] = [559, 713, 15];
    const distance = turnDistance(width, height, room);
    let previous = Infinity;
    for (let step = 0; step <= 40; step += 1) {
      const { degrees, edge, lift } = leafAt(step / 40, width, 2, distance);
      const raised = width * Math.sin(degrees * Math.PI / 180);
      expect((height / 2) * (distance / (distance - raised) - 1)).toBeLessThanOrEqual(room + 0.1);
      expect(edge).toBeLessThan(previous);
      expect(lift).toBeGreaterThanOrEqual(0);
      previous = edge;
    }
    expect(leafAt(0, width, 2, distance)).toEqual({ degrees: 0, edge: width, lift: 0 });
    expect(leafAt(1, width, 1, distance).degrees).toBeCloseTo(90);
  });

  it('mounts only the neighbouring spreads', () => {
    expect(mountedPages(0, 400, 2)).toEqual([0, 1, 2, 3]);
    expect(mountedPages(100, 400, 2)).toEqual([198, 199, 200, 201, 202, 203]);
    expect(mountedPages(2, 3, 1)).toEqual([1, 2]);
  });
});

describe('page size', () => {
  it('uses two pages only when both columns are comfortable', () => {
    expect(bookGeometry(1050, 640, defaultSettings).pagesPerSpread).toBe(2);
    expect(bookGeometry(1050, 640, { ...defaultSettings, size: 32 }).pagesPerSpread).toBe(1);
    expect(bookGeometry(1050, 1400, defaultSettings).pagesPerSpread).toBe(1);
    expect(bookGeometry(700, 900, { ...defaultSettings, layout: 'two' }).pagesPerSpread).toBe(2);
    expect(bookGeometry(360, 700, { ...defaultSettings, layout: 'two' }).pagesPerSpread).toBe(1);
  });

  it('keeps text inside a phone page and whole lines on it', () => {
    const { contentWidth, contentHeight, pageWidth, line } = bookGeometry(360, 640, defaultSettings);
    expect(pageWidth).toBe(360);
    expect(contentWidth).toBe(288);
    expect(line).toBe(28);
    expect(contentHeight % line).toBe(0);
  });

  it('divides body text into even lines and nothing else', () => {
    expect(evenLines(84, 28)).toEqual([28, 56, 84]);
    expect(evenLines(90, 28)).toBeNull();
  });
});

describe('source regions', () => {
  it('turns boxes with the page', () => {
    const box = [0.1, 0.2, 0.3, 0.6] as const;
    const rounded = (rotation: number) => displayBox(box, rotation).map((value) => Math.round(value * 100) / 100);
    expect(rounded(0)).toEqual([0.1, 0.2, 0.3, 0.6]);
    expect(rounded(90)).toEqual([0.4, 0.1, 0.8, 0.3]);
    expect(rounded(180)).toEqual([0.7, 0.4, 0.9, 0.8]);
    expect(rounded(270)).toEqual([0.2, 0.7, 0.6, 0.9]);
  });

  it('sets a picture inside a line in proportion to its text', () => {
    const pages = new Map([[0, { width: 600, height: 800, rotation: 0 }], [1, { width: 600, height: 800, rotation: 90 }]]);
    const { blocks: [block] } = sampleDocument([{ id: 'a', text: 'Add cup of oil.' }]);
    if (!block || !isTextBlock(block)) throw new Error('Expected text.');
    const size = (kind: InlineRegion['kind'], height: number, width = 0.02) => (
      inlineSize({ at: 4, bbox: [0.2, 0, 0.2 + width, height], pageIndex: 0, kind }, block, pages)
    );
    expect(size('mark', 0.018).height).toBeCloseTo(0.9);
    expect(size('mark', 0.018).ratio).toBeCloseTo((0.02 * 600) / (0.018 * 800));
    // Never too small to see, never so large that it reaches other lines.
    expect(size('mark', 0.004).height).toBe(0.8);
    expect(size('mark', 0.05).height).toBe(1.1);
    expect(size('fraction', 0.01).height).toBe(1.3);
    expect(size('icon', 0.01, 0.5).height * size('icon', 0.01, 0.5).ratio).toBeLessThanOrEqual(12.001);
    expect(inlineSize({ at: 0, bbox: [0, 0, 1, 1], pageIndex: 7, kind: 'mark' }, block, pages)).toEqual({ height: 1, ratio: 1 });
  });

  it('fits a crop without stretching it', () => {
    const page = { width: 600, height: 800, rotation: 0 };
    expect(cropSize([0, 0, 0.5, 0.25], page, 1000, 1000)).toEqual({ width: 450, height: 300 });
    expect(cropSize([0, 0, 1, 1], page, 300, 1000)).toEqual({ width: 300, height: 400 });
    expect(cropSize([0, 0, 1, 1], page, 1000, 200)).toEqual({ width: 150, height: 200 });
  });
});

describe('notes about the text', () => {
  it('names pages the way a reader counts them', () => {
    expect(formatPages([0])).toBe('page 1');
    expect(formatPages([4, 0, 1, 2, 2])).toBe('pages 1–3 and 5');
    expect(formatPages([0, 2, 4])).toBe('pages 1, 3 and 5');
  });

  const page = { totalRuns: 3, inBlocks: 3, inRegions: 0, excluded: [], warnings: [] };

  it('lists warnings first, then every removed header', () => {
    const document = sampleDocument([{ id: 'a', text: 'Text' }, { id: 'b', region: true }]);
    const box = [0, 0, 1, 0.1] as const;
    const header = (text: string) => ({ text, bbox: box, reason: 'running-header' as const });
    document.coverage = [
      { ...page, pageIndex: 0, inBlocks: 1, inRegions: 1, warnings: ['uncertain-order'], excluded: [header('THE HARBOUR')] },
      { ...page, pageIndex: 1, inBlocks: 1, warnings: ['uncertain-order'], excluded: [header('Question 1')] },
    ];
    expect(coverageNotes(document)).toEqual([
      { kind: 'warning', text: 'The text may be in the wrong order: PDF pages 1–2.' },
      { kind: 'warning', text: 'Some text could not be placed: PDF page 2.' },
      { kind: 'left-out', text: 'Repeated page headers on PDF pages 1–2.', removed: ['“THE HARBOUR” on page 1', '“Question 1” on page 2'] },
      { kind: 'picture', text: '1 picture or drawing is shown as on the original page: PDF page 1.' },
    ]);
  });

  it('keeps pictures, tables and pictures inside the text apart', () => {
    const document = sampleDocument([{ id: 'a', region: true }, { id: 'b', region: true }, { id: 'c', region: true }, { id: 'd', text: 'Add cup.' }]);
    const [, table, lost, text] = document.blocks;
    if (table?.type !== 'region' || lost?.type !== 'region' || !text || !isTextBlock(text)) throw new Error('Unexpected sample.');
    table.kind = 'table';
    lost.loss = 'picture';
    text.inlineRegions = [{ at: 4, bbox: [0, 0, 0.1, 0.1], pageIndex: 0, kind: 'fraction' }];
    const notes = coverageNotes(document).map(({ text: note }) => note);
    expect(notes).toEqual([
      '1 picture or drawing is shown as on the original page: PDF page 1.',
      '1 table, equation or similar part is shown as a picture of the original, because turning the layout into text could change its meaning: PDF page 1.',
      'Small pictures inside the text, such as tick boxes or fractions, are shown as on the original page: PDF page 1.',
    ]);
  });

  it('always says when text came from a scan, even a clear one', () => {
    const document = sampleDocument([{ id: 'a', text: 'Typed' }, { id: 'b', text: 'Read' }, { id: 'c', text: 'Read' }]);
    document.blocks.slice(1).forEach((block, index) => {
      block.origin = 'ocr';
      block.sources = block.sources.map((source) => ({ ...source, pageIndex: index + 1 }));
    });
    document.coverage = [0, 1, 2].map((pageIndex) => ({ ...page, pageIndex }));
    expect(coverageNotes(document)).toEqual([
      { kind: 'warning', text: 'The text on PDF pages 2–3 was read from a scan. It may contain mistakes.' },
    ]);
  });

  it('claims only what the ledger knows', () => {
    const document = sampleDocument([{ id: 'a', text: 'Text' }]);
    document.coverage = [{ ...page, pageIndex: 0 }];
    expect(coverageNotes(document)).toEqual([]);
    expect(plainSummary(document)).toBe('All the text found in the PDF is included.');
    document.coverage[0]!.omittedGraphics = [{ bbox: [0, 0, 1, 0.1], reason: 'unplaced' }];
    expect(coverageNotes(document).map(({ kind }) => kind)).toEqual(['left-out']);
    document.coverage[0]!.warnings = ['graphics-omitted'];
    expect(coverageNotes(document).map(({ kind }) => kind)).toEqual(['warning']);
  });
});

it('names the source pages of the text on screen', () => {
  const { blocks } = sampleDocument([{ id: 'a', text: '0123456789' }, { id: 'b', region: true }]);
  blocks[0]!.sources = [0, 1].map((pageIndex) => ({ pageIndex, bbox: [0, 0, 1, 1], start: pageIndex * 5, end: pageIndex * 5 + 5 }));
  blocks[1]!.sources = [{ pageIndex: 2, bbox: [0, 0, 1, 1], start: 0, end: 0 }];
  expect(sourcePagesOf(blocks, [{ blockIndex: 0, start: 0, end: 5 }])).toEqual([0]);
  expect(sourcePagesOf(blocks, [{ blockIndex: 0, start: 3, end: 10 }, { blockIndex: 1, start: 0, end: 0 }])).toEqual([0, 1, 2]);
  expect(sourcePagesOf(blocks, [])).toBeNull();
});

it('keeps a highlight that cannot be placed visible as unplaced', () => {
  const document = sampleDocument([{ id: 'a', text: 'A sentence worth keeping.' }]);
  const locator = createLocator(document, [{ blockId: 'a', start: 2, end: 10 }])!;
  const changed = sampleDocument([{ id: 'a', text: 'Different words.' }], 'revision-2');
  expect(placeHighlights(document, [{ id: 'h', locator }])[0]?.ranges).toEqual(locator.ranges);
  expect(placeHighlights(changed, [{ id: 'h', locator }])).toEqual([{ id: 'h', text: 'sentence', ranges: null }]);
});
