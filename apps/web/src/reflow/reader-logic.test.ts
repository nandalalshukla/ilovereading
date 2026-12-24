import { describe, expect, it } from 'vitest';
import { coverageNotes, formatPages } from './coverage-notes';
import { createLocator } from './locator';
import { placeHighlights } from './session';
import { bookGeometry, defaultSettings } from './settings';
import { cropSize, displayBox } from './source-geometry';
import { sampleDocument } from './test-support';
import { dragCompletes, mountedPages, requestTurn } from './turn';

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
    const { contentWidth, contentHeight, pageWidth } = bookGeometry(360, 640, defaultSettings);
    expect(pageWidth).toBe(360);
    expect(contentWidth).toBe(288);
    expect(contentHeight / (18 * 1.55)).toBeCloseTo(Math.round(contentHeight / (18 * 1.55)));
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

  it('lists warnings before what was left out', () => {
    const document = sampleDocument([{ id: 'a', text: 'Text' }, { id: 'b', region: true }]);
    const box = [0, 0, 1, 0.1] as const;
    document.coverage = [
      { pageIndex: 0, totalRuns: 3, inBlocks: 1, inRegions: 1, warnings: ['uncertain-order'], excluded: [{ text: 'THE HARBOUR', bbox: box, reason: 'running-header' }] },
      { pageIndex: 1, totalRuns: 3, inBlocks: 1, inRegions: 0, warnings: ['uncertain-order'], excluded: [{ text: 'THE HARBOUR', bbox: box, reason: 'running-header' }] },
    ];
    expect(coverageNotes(document).map(({ text }) => text)).toEqual([
      'The text may be in the wrong order: PDF pages 1–2.',
      'Some text could not be placed: PDF page 2.',
      '1 part is shown as a picture of the original, because turning the layout into text could change its meaning: PDF page 1.',
      'Repeated page headers are left out of the text: “THE HARBOUR”, PDF pages 1–2.',
    ]);
  });
});

it('keeps a highlight that cannot be placed visible as unplaced', () => {
  const document = sampleDocument([{ id: 'a', text: 'A sentence worth keeping.' }]);
  const locator = createLocator(document, [{ blockId: 'a', start: 2, end: 10 }])!;
  const changed = sampleDocument([{ id: 'a', text: 'Different words.' }], 'revision-2');
  expect(placeHighlights(document, [{ id: 'h', locator }])[0]?.ranges).toEqual(locator.ranges);
  expect(placeHighlights(changed, [{ id: 'h', locator }])).toEqual([{ id: 'h', text: 'sentence', ranges: null }]);
});
