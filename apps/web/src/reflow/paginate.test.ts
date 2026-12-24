import { describe, expect, it } from 'vitest';
import { createChunker, createPaginator, keepsWithNext, pageAt, splitByHighlights } from './paginate';
import type { MeasuredBlock } from './paginate';
import { sampleDocument } from './test-support';

const lineHeight = 10;
const lineLength = 100;

function textBlock(blockIndex: number, lines: number, extra: Partial<MeasuredBlock> = {}): MeasuredBlock {
  return {
    blockIndex, gap: 0, height: lines * lineHeight, length: lines * lineLength, keepWithNext: false,
    lines: () => Array.from({ length: lines }, (_, index) => (index + 1) * lineHeight),
    offsetAtLine: (line) => line * lineLength,
    ...extra,
  };
}

function paginate(pageHeight: number, blocks: MeasuredBlock[]) {
  const paginator = createPaginator(pageHeight);
  blocks.forEach((block) => paginator.add(block));
  return paginator.finish();
}

const shape = (pages: ReturnType<typeof paginate>) => pages
  .map(({ fragments }) => fragments.map(({ blockIndex, start, end }) => [blockIndex, start / lineLength, end / lineLength]));

describe('pagination', () => {
  it('cuts a paragraph at a line and continues it without losing text', () => {
    const pages = paginate(50, [textBlock(0, 12)]);
    expect(shape(pages)).toEqual([[[0, 0, 5]], [[0, 5, 10]], [[0, 10, 12]]]);
    expect(pages.map(({ fragments }) => [fragments[0]?.isStart, fragments[0]?.isEnd]))
      .toEqual([[true, false], [false, false], [false, true]]);
  });

  it('avoids a single line at the foot or head of a page', () => {
    expect(shape(paginate(50, [textBlock(0, 4), textBlock(1, 4)]))).toEqual([[[0, 0, 4]], [[1, 0, 4]]]);
    expect(shape(paginate(50, [textBlock(0, 6)]))).toEqual([[[0, 0, 4]], [[0, 4, 6]]]);
    expect(shape(paginate(50, [textBlock(0, 3), textBlock(1, 3)]))).toEqual([[[0, 0, 3]], [[1, 0, 3]]]);
  });

  it('moves a heading along with the text it introduces', () => {
    const heading = textBlock(1, 1, { keepWithNext: true, gap: 10 });
    expect(shape(paginate(50, [textBlock(0, 3), heading, textBlock(2, 6)])))
      .toEqual([[[0, 0, 3]], [[1, 0, 1], [2, 0, 4]], [[2, 4, 6]]]);
    expect(shape(paginate(60, [textBlock(0, 2), heading, textBlock(2, 6)])))
      .toEqual([[[0, 0, 2], [1, 0, 1], [2, 0, 2]], [[2, 2, 6]]]);
  });

  it('drops the space above the first block of a page', () => {
    const pages = paginate(30, [textBlock(0, 3, { gap: 20 }), textBlock(1, 3, { gap: 20 })]);
    expect(pages.map(({ height }) => height)).toEqual([30, 30]);
  });

  it('never splits a picture and still ends when nothing fits', () => {
    const picture = textBlock(1, 4, { lines: null, length: 0 });
    expect(shape(paginate(50, [textBlock(0, 3), picture]))).toEqual([[[0, 0, 3]], [[1, 0, 0]]]);
    expect(paginate(5, [textBlock(0, 3)]).flatMap(({ fragments }) => fragments.map(({ end }) => end))).toEqual([100, 200, 300]);
    expect(paginate(5, [picture])).toHaveLength(1);
    expect(paginate(50, [])).toEqual([]);
  });

  it('covers every character once for many shapes', () => {
    for (let seed = 1; seed < 200; seed += 1) {
      const blocks = Array.from({ length: 12 }, (_, index) => textBlock(index, (seed * (index + 3)) % 9 + 1, {
        gap: (seed + index) % 3 * 5, keepWithNext: (seed + index) % 5 === 0,
      }));
      const pageHeight = 20 + (seed % 7) * 10;
      const fragments = paginate(pageHeight, blocks).flatMap((page) => {
        expect(page.height).toBeLessThanOrEqual(pageHeight + 1);
        return page.fragments;
      });
      let at = 0;
      for (const block of blocks) {
        let offset = 0;
        while (offset < block.length) {
          const fragment = fragments[at]!;
          expect(fragment).toMatchObject({ blockIndex: block.blockIndex, start: offset });
          offset = fragment.end;
          at += 1;
        }
        expect(offset).toBe(block.length);
      }
      expect(at).toBe(fragments.length);
    }
  });

  it('finds the page for a text position', () => {
    const pages = paginate(50, [textBlock(0, 12), textBlock(1, 4)]);
    expect(pageAt(pages, 0, 0)).toBe(0);
    expect(pageAt(pages, 0, 499)).toBe(0);
    expect(pageAt(pages, 0, 500)).toBe(1);
    expect(pageAt(pages, 1, 0)).toBe(2);
    expect(pageAt([], 4, 0)).toBe(0);
  });
});

it('groups whole blocks for scrolling', () => {
  const chunker = createChunker(50);
  [textBlock(0, 3), textBlock(1, 3), textBlock(2, 1)].forEach((block) => chunker.add(block));
  expect(shape(chunker.finish())).toEqual([[[0, 0, 3], [1, 0, 3]], [[2, 0, 1]]]);
});

it('keeps headings and captions with their neighbours', () => {
  const { blocks } = sampleDocument([
    { id: 'heading', type: 'heading', text: 'Results' }, { id: 'above', type: 'caption', text: 'Table 1' },
    { id: 'table', region: true }, { id: 'figure', region: true }, { id: 'below', type: 'caption', text: 'Figure 1' },
    { id: 'last', type: 'heading', text: 'End' },
  ]);
  expect(blocks.map((_, index) => keepsWithNext(blocks, index))).toEqual([true, true, false, true, false, false]);
});

it('cuts text where overlapping highlights begin and end', () => {
  const range = (start: number, end: number) => ({ blockId: 'a', start, end });
  const parts = splitByHighlights('0123456789', 2, 9, [{ id: 'x', range: range(0, 5) }, { id: 'y', range: range(4, 7) }]);
  expect(parts).toEqual([
    { text: '23', start: 2, highlightIds: ['x'] },
    { text: '4', start: 4, highlightIds: ['x', 'y'] },
    { text: '56', start: 5, highlightIds: ['y'] },
    { text: '78', start: 7, highlightIds: [] },
  ]);
});
