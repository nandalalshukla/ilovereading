import { isTextBlock } from '../document/model';
import type { Block, TextRange } from '../document/model';

/** Part of a block on one page. Regions always have start = end = 0. */
export type Fragment = {
  blockIndex: number;
  start: number;
  end: number;
  isStart: boolean;
  isEnd: boolean;
};

export type BookPage = { fragments: Fragment[]; height: number };

export type MeasuredBlock = {
  blockIndex: number;
  /** Space above the block, dropped at the top of a page. */
  gap: number;
  height: number;
  /** UTF-16 length, 0 for regions. */
  length: number;
  keepWithNext: boolean;
  /** Bottom of each line from the top of the block. Null when the block cannot be split. */
  lines: (() => number[]) | null;
  /** First text offset on a line. */
  offsetAtLine: (line: number) => number;
};

const minimumLines = 2;
// Browsers lay out in 1/64 px steps, so exact comparisons can push a line that fits.
const tolerance = 0.5;

/** Takes blocks in order, so measuring can stop to let the browser respond. */
export function createPaginator(pageHeight: number) {
  const pages: BookPage[] = [];
  let page: BookPage = { fragments: [], height: 0 };
  let waiting: MeasuredBlock[] = [];

  const isEmpty = () => page.fragments.length === 0;
  const gapOf = (block: MeasuredBlock) => (isEmpty() ? 0 : block.gap);

  function finishPage() {
    if (isEmpty()) return;
    pages.push(page);
    page = { fragments: [], height: 0 };
  }

  function push(block: MeasuredBlock, start: number, end: number, height: number) {
    page.height += gapOf(block) + height;
    page.fragments.push({
      blockIndex: block.blockIndex, start, end, isStart: start === 0, isEnd: end === block.length,
    });
  }

  function minimumHeight(block: MeasuredBlock) {
    const lines = block.lines?.() ?? [];
    return lines.length > minimumLines * 2 - 1 ? lines[minimumLines - 1]! : block.height;
  }

  function place(block: MeasuredBlock) {
    if (page.height + gapOf(block) + block.height <= pageHeight + tolerance) {
      push(block, 0, block.length, block.height);
      return;
    }
    const lines = block.lines?.() ?? [];
    if (lines.length < 2) {
      finishPage();
      push(block, 0, block.length, block.height);
      return;
    }

    let first = 0;
    while (first < lines.length) {
      const top = first === 0 ? 0 : lines[first - 1]!;
      const available = pageHeight + tolerance - page.height - (first === 0 ? gapOf(block) : 0);
      let next = first;
      while (next < lines.length && lines[next]! - top <= available) next += 1;
      const isFinal = next === lines.length;
      if (!isFinal && lines.length - next < minimumLines) next = lines.length - minimumLines;
      if (!isFinal && next - first < minimumLines && !isEmpty()) {
        finishPage();
        continue;
      }
      // A page shorter than one line still has to make progress.
      next = Math.max(next, first + 1);
      const start = first === 0 ? 0 : block.offsetAtLine(first);
      const end = next === lines.length ? block.length : block.offsetAtLine(next);
      push(block, start, end, lines[next - 1]! - top);
      first = next;
      if (first < lines.length) finishPage();
    }
  }

  function flush() {
    if (waiting.length === 0) return;
    let needed = 0;
    waiting.forEach((block, index) => {
      needed += index === 0 ? gapOf(block) : block.gap;
      needed += index === waiting.length - 1 ? minimumHeight(block) : block.height;
    });
    if (page.height + needed > pageHeight + tolerance) finishPage();
    waiting.forEach(place);
    waiting = [];
  }

  return {
    pages,
    add(block: MeasuredBlock) {
      waiting.push(block);
      if (!block.keepWithNext) flush();
    },
    finish() {
      flush();
      finishPage();
      return pages;
    },
  };
}

/** Groups whole blocks for the scrolling view, where nothing has to be cut. */
export function createChunker(targetHeight: number) {
  const pages: BookPage[] = [];
  let page: BookPage = { fragments: [], height: 0 };
  function finishChunk() {
    if (page.fragments.length > 0) pages.push(page);
    page = { fragments: [], height: 0 };
  }
  return {
    pages,
    add(block: MeasuredBlock) {
      page.height += block.gap + block.height;
      page.fragments.push({ blockIndex: block.blockIndex, start: 0, end: block.length, isStart: true, isEnd: true });
      if (page.height >= targetHeight) finishChunk();
    },
    finish() {
      finishChunk();
      return pages;
    },
  };
}

/** Headings stay with their text, and pictures stay with the caption on either side. */
export function keepsWithNext(blocks: readonly Block[], index: number) {
  const block = blocks[index];
  const next = blocks[index + 1];
  if (!block || !next) return false;
  return block.type === 'heading'
    || (block.type === 'region' && next.type === 'caption')
    || (block.type === 'caption' && next.type === 'region' && blocks[index - 1]?.type !== 'region');
}

export function pageAt(pages: readonly BookPage[], blockIndex: number, offset: number) {
  let low = 0;
  let high = pages.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const first = pages[middle]?.fragments[0];
    if (first && (first.blockIndex < blockIndex || (first.blockIndex === blockIndex && first.start <= offset))) low = middle;
    else high = middle - 1;
  }
  return low;
}

export type TextPart = { text: string; start: number; highlightIds: string[] };

/** Cuts a fragment's text where highlights begin and end. */
export function splitByHighlights(
  text: string, start: number, end: number, highlights: readonly { id: string; range: TextRange }[],
): TextPart[] {
  const cuts = new Set([start, end]);
  for (const { range } of highlights) {
    if (range.start > start && range.start < end) cuts.add(range.start);
    if (range.end > start && range.end < end) cuts.add(range.end);
  }
  const offsets = [...cuts].sort((a, b) => a - b);
  return offsets.slice(0, -1).map((from, index) => {
    const to = offsets[index + 1]!;
    return {
      text: text.slice(from, to),
      start: from,
      highlightIds: highlights.filter(({ range }) => range.start <= from && range.end >= to).map(({ id }) => id),
    };
  });
}

export function firstTextOffset(blocks: readonly Block[], fragment: Fragment) {
  const block = blocks[fragment.blockIndex];
  if (!block || !isTextBlock(block)) return 0;
  const visible = block.text.slice(fragment.start, fragment.end).search(/\S/);
  return fragment.start + Math.max(0, visible);
}
