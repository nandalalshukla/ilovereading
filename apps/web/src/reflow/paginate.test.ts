import { describe, expect, it } from 'vitest';
import {
  chapterStarts, createChunker, createPaginator, joinsNext, keepsWithNext, markerLength, pageAt, setApart, splitByHighlights, splitByStyles,
} from './paginate';
import type { MeasuredBlock } from './paginate';
import { sampleDocument } from './test-support';

const lineHeight = 10;
const lineLength = 100;

function textBlock(blockIndex: number, lines: number, extra: Partial<MeasuredBlock> = {}): MeasuredBlock {
  return {
    blockIndex, gap: 0, height: lines * lineHeight, length: lines * lineLength,
    keepWithNext: false, joinsNext: false, startsPage: false,
    lines: () => Array.from({ length: lines }, (_, index) => (index + 1) * lineHeight),
    offsetAtLine: (line) => line * lineLength,
    ...extra,
  };
}

function paginate(pageHeight: number, blocks: MeasuredBlock[]) {
  const paginator = createPaginator(pageHeight, lineHeight);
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

  it('puts text after a heading or picture back on whole lines', () => {
    const heading = { ...textBlock(1, 1, { gap: 10, keepWithNext: true }), height: 14 };
    const [first] = paginate(100, [textBlock(0, 2), heading, textBlock(2, 2)]);
    const [, placed] = first!.fragments;
    expect(placed!.above).toBeCloseTo(3.6);
    expect(placed!.above + placed!.below).toBeCloseTo(6);
    expect(first!.height).toBeCloseTo(70);
    // At the top of a page nothing pushes the heading down.
    const [top] = paginate(100, [heading, textBlock(2, 2)]);
    expect(top!.fragments[0]).toMatchObject({ above: 0, below: 6 });
  });

  it('spaces a picture and its caption as one unit', () => {
    const picture = textBlock(1, 0, { height: 23, gap: 10, length: 0, lines: null, keepWithNext: true, joinsNext: true });
    const caption = { ...textBlock(2, 1, { gap: 4 }), height: 12 };
    const [page] = paginate(100, [textBlock(0, 1), picture, caption, textBlock(3, 1)]);
    expect(page!.fragments[1]).toMatchObject({ below: 0 });
    expect(page!.fragments[1]!.above).toBeCloseTo(0.6);
    expect(page!.height).toBeCloseTo(70);
  });

  it('starts a chapter on a new page together with its second heading', () => {
    const chapter = textBlock(1, 1, { startsPage: true, keepWithNext: true, joinsNext: true, gap: 10 });
    const name = textBlock(2, 1, { keepWithNext: true });
    expect(shape(paginate(100, [textBlock(0, 1), chapter, name, textBlock(3, 1)])))
      .toEqual([[[0, 0, 1]], [[1, 0, 1], [2, 0, 1], [3, 0, 1]]]);
  });

  it('sees where the source left a gap or began a new page', () => {
    const { blocks } = sampleDocument(['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, text: `Text ${id}` })));
    const place = (index: number, pageIndex: number, top: number, height = 0.02) => {
      blocks[index]!.sources = [{ pageIndex, bbox: [0.1, top, 0.9, top + height], start: 0, end: 6 }];
    };
    place(0, 0, 0.8);
    place(1, 0, 0.828);
    // Less than two lines lower is ordinary spacing.
    place(2, 0, 0.88);
    // The page before was full, so the text only ran on.
    place(3, 1, 0.1);
    place(4, 3, 0.1);
    expect([...setApart(blocks)].sort()).toEqual([2, 4]);
    place(2, 0, 0.86);
    expect([...setApart(blocks)].sort()).toEqual([4]);
    // Sideways text is as tall as a paragraph, so distances between it say nothing.
    place(1, 0, 0.1, 0.3);
    place(2, 0, 0.8, 0.02);
    expect([...setApart(blocks)].sort()).toEqual([4]);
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

describe('notices between the text', () => {
  const notice = (blockIndex: number, height: number, extra: Partial<MeasuredBlock> = {}) => textBlock(blockIndex, 0, {
    height, lines: null, keepWithNext: true, notice: { compactHeight: 10 }, ...extra,
  });
  const kinds = (pages: ReturnType<typeof paginate>) => pages.map(({ fragments }) => fragments.map((fragment) => fragment.notice ?? fragment.blockIndex));

  it('take whole lines and stay with the start of the text below', () => {
    const [first, second] = paginate(70, [textBlock(0, 3), notice(1, 24, { gap: 10 }), textBlock(1, 6)]);
    expect(first!.fragments.map(({ blockIndex }) => blockIndex)).toEqual([0]);
    expect(second!.fragments[0]).toMatchObject({ blockIndex: 1, start: 0, end: 0, notice: 'full', above: 0, below: 6 });
    expect(second!.fragments[1]).toMatchObject({ blockIndex: 1, start: 0, end: 400 });
  });

  it('take a short form where the page would have no room for text', () => {
    const heading = textBlock(1, 3, { keepWithNext: true });
    expect(kinds(paginate(60, [textBlock(0, 1), notice(1, 45), heading, textBlock(2, 6)])))
      .toEqual([[0], ['compact', 1, 2], [2]]);
    expect(kinds(paginate(60, [textBlock(0, 1), notice(1, 20), heading, textBlock(2, 6)]))[1]![0]).toBe('compact');
    expect(kinds(paginate(80, [textBlock(0, 2), notice(1, 20), heading, textBlock(2, 6)]))[1]![0]).toBe('full');
  });

  it('never fill a page alone, whatever the sizes are', () => {
    for (let seed = 1; seed < 400; seed += 1) {
      const pageHeight = 30 + (seed % 9) * 10;
      const blocks = Array.from({ length: 12 }, (_, index) => {
        const lines = (seed * (index + 3)) % 9 + 1;
        const isMark = (seed + index) % 6 === 5;
        const holdsNext = (seed + index) % 6 === 4 && index < 11;
        return [
          ...((seed * 7 + index) % 4 === 0 && !isMark ? [notice(index, 5 + (seed * index) % 60, { gap: 10 })] : []),
          isMark && index > 0
            ? textBlock(index, 0, { height: 17, length: 0, lines: null, gap: 10 })
            : textBlock(index, lines, { gap: seed % 3 * 5, keepWithNext: (seed + index) % 5 === 0 && !holdsNext, holdsNext }),
        ];
      }).flat();
      const isMark = (blockIndex: number) => blocks.some((block) => block.blockIndex === blockIndex && block.height === 17 && !block.notice);
      const pages = paginate(pageHeight, blocks);
      for (const { fragments } of pages) {
        expect(fragments.some(({ notice: kind, blockIndex }) => !kind && !isMark(blockIndex)), `seed ${seed}`).toBe(true);
      }
      expect(pages.flatMap(({ fragments }) => fragments).filter(({ isStart }) => isStart).map(({ blockIndex, notice: kind }) => [blockIndex, Boolean(kind)]))
        .toEqual(blocks.map((block) => [block.blockIndex, Boolean(block.notice)]));
    }
  });

  it('are part of the scrolling view', () => {
    const chunker = createChunker(1000);
    for (const block of [textBlock(0, 1), notice(1, 24), textBlock(1, 1)]) chunker.add(block);
    expect(kinds(chunker.finish())).toEqual([[0, 'full', 1]]);
  });

  it('start the page of a chapter', () => {
    const heading = textBlock(1, 1, { startsPage: true, keepWithNext: true });
    expect(kinds(paginate(100, [textBlock(0, 1), notice(1, 20, { startsPage: true }), heading, textBlock(2, 1)])))
      .toEqual([[0], ['full', 1, 2]]);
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
  expect(blocks.map((_, index) => joinsNext(blocks, index))).toEqual([false, true, false, true, false, false]);
});

it('finds chapters that the source starts on a new page after an unfinished one', () => {
  const { blocks } = sampleDocument([
    { id: 'a', text: 'Long page' }, { id: 'b', type: 'heading', text: 'Runs on' }, { id: 'c', text: 'Short page' },
    { id: 'd', type: 'heading', text: 'Chapter' }, { id: 'e', type: 'heading', text: 'Its name' }, { id: 'f', text: 'Full page' },
    { id: 'g', text: 'No heading' },
  ]);
  const placed = [[0, 0.88], [1, 0.12], [1, 0.4], [2, 0.12], [2, 0.2], [2, 0.88], [3, 0.88]] as const;
  blocks.forEach((block, index) => {
    const [pageIndex, bottom] = placed[index]!;
    block.sources = [{ pageIndex, bbox: [0.1, bottom - 0.02, 0.9, bottom], start: 0, end: 1 }];
  });
  expect([...chapterStarts(blocks)]).toEqual([3]);
});

it('knows typed bullets and numbers', () => {
  expect(['• One', '10. Ten', '(iv) Four', '[3] Three', 'Drawn bullet', '1984 was'].map(markerLength)).toEqual([2, 4, 5, 4, 0, 0]);
});

it('cuts text where styles overlap without changing it', () => {
  const parts = splitByStyles('may must10 leave', 0, 16, [
    { start: 4, end: 10, kind: 'strike' }, { start: 8, end: 10, kind: 'superscript' },
  ]);
  expect(parts.map(({ text, kinds }) => [text, kinds]))
    .toEqual([['may ', []], ['must', ['strike']], ['10', ['strike', 'superscript']], [' leave', []]]);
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
