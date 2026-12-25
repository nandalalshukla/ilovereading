import { isTextBlock } from '../document/model';
import type { Block, InlineStyle, RegionBlock, SourceSpan, TextRange } from '../document/model';

/** Part of a block on one page. Regions always have start = end = 0. */
export type Fragment = {
  blockIndex: number;
  start: number;
  end: number;
  isStart: boolean;
  isEnd: boolean;
  /** Added space that puts the text after a heading or picture back on whole lines. */
  above: number;
  below: number;
  /** Not the block, but the notice before it. A page with little room gets the short form. */
  notice?: 'full' | 'compact';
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
  /** Spaced as one unit with the next block, such as a picture with its caption. */
  joinsNext: boolean;
  startsPage: boolean;
  /** Bottom of each line from the top of the block. Null when the block cannot be split. */
  lines: (() => number[]) | null;
  /** First text offset on a line. */
  offsetAtLine: (line: number) => number;
  /** This is the notice before the block. */
  notice?: { compactHeight: number };
  /** The next block only says what is missing after this text, and never starts a page without it. */
  holdsNext?: boolean;
};

type WaitingBlock = MeasuredBlock & { held?: readonly number[] };

/** Puts a block below the last line of the text before it. */
function hold(text: WaitingBlock, next: MeasuredBlock): WaitingBlock {
  const height = text.height + next.gap + next.height;
  const { lines } = text;
  return {
    ...text, height,
    held: [...text.held ?? [], next.blockIndex],
    lines: lines && (() => [...lines().slice(0, -1), height]),
    holdsNext: next.holdsNext ?? false,
    keepWithNext: next.keepWithNext,
  };
}

type StartNotices = { startNotices: ReadonlyMap<number, unknown> };

/** A block that is not cut, after the notice that belongs before it. */
export function wholeBlock(blocks: readonly Block[], blockIndex: number, { startNotices }: StartNotices): Fragment[] {
  const block = blocks[blockIndex];
  const whole = { blockIndex, start: 0, end: block && isTextBlock(block) ? block.text.length : 0, isStart: true, isEnd: true, above: 0, below: 0 };
  return startNotices.has(blockIndex) ? [{ ...whole, end: 0, notice: 'full' }, whole] : [whole];
}

const minimumLines = 2;
// Browsers lay out in 1/64 px steps, so exact comparisons can push a line that fits.
const tolerance = 0.5;
/** Added space goes mostly above, so a heading stays closer to its own text. */
const shareAbove = 0.6;

/** Takes blocks in order, so measuring can stop to let the browser respond. */
export function createPaginator(pageHeight: number, line: number) {
  const pages: BookPage[] = [];
  let page: BookPage = { fragments: [], height: 0 };
  let waiting: WaitingBlock[] = [];

  const isEmpty = () => page.fragments.length === 0;
  /** Going on to the next page now would leave this one without text. */
  const hasNoText = () => page.fragments.every(({ notice }) => notice !== undefined);
  const gapOf = (block: MeasuredBlock) => (isEmpty() ? 0 : block.gap);
  const wholeLines = (height: number) => Math.max(0, Math.ceil((height - tolerance) / line)) * line;

  function finishPage() {
    if (isEmpty()) return;
    pages.push(page);
    page = { fragments: [], height: 0 };
  }

  function push(block: WaitingBlock, start: number, end: number, height: number, above: number, settles: boolean) {
    const isEnd = end === block.length;
    const bottom = page.height + gapOf(block) + above + height;
    const below = isEnd && settles ? Math.max(0, wholeLines(bottom) - bottom) : 0;
    page.height = bottom + below;
    page.fragments.push({
      blockIndex: block.blockIndex, start, end, isStart: start === 0, isEnd, above, below,
      ...(block.notice ? { notice: block.height === block.notice.compactHeight ? 'compact' : 'full' } : {}),
    });
    if (!isEnd) return;
    for (const blockIndex of block.held ?? []) {
      page.fragments.push({ blockIndex, start: 0, end: 0, isStart: true, isEnd: true, above: 0, below: 0 });
    }
  }

  function minimumHeight(block: MeasuredBlock) {
    const lines = block.lines?.() ?? [];
    return lines.length > minimumLines * 2 - 1 ? lines[minimumLines - 1]! : block.height;
  }

  /** `settles` ends the block on a whole line, whatever its own height is. */
  function place(block: WaitingBlock, spaceAbove: number, settles: boolean) {
    const above = isEmpty() ? 0 : spaceAbove;
    if (page.height + gapOf(block) + above + block.height <= pageHeight + tolerance) {
      push(block, 0, block.length, block.height, above, settles);
      return;
    }
    const lines = block.lines?.() ?? [];
    if (lines.length < 2) {
      if (!hasNoText()) finishPage();
      push(block, 0, block.length, block.height, 0, settles);
      return;
    }

    let first = 0;
    while (first < lines.length) {
      const top = first === 0 ? 0 : lines[first - 1]!;
      const lead = first === 0 && !isEmpty() ? above : 0;
      const available = pageHeight + tolerance - page.height - (first === 0 ? gapOf(block) + lead : 0);
      let next = first;
      while (next < lines.length && lines[next]! - top <= available) next += 1;
      const isFinal = next === lines.length;
      if (!isFinal && lines.length - next < minimumLines) next = lines.length - minimumLines;
      if (!isFinal && next - first < minimumLines && !hasNoText()) {
        finishPage();
        continue;
      }
      // A page shorter than one line still has to make progress.
      next = Math.max(next, first + 1);
      const start = first === 0 ? 0 : block.offsetAtLine(first);
      const end = next === lines.length ? block.length : block.offsetAtLine(next);
      push(block, start, end, lines[next - 1]! - top, lead, settles);
      first = next;
      if (first < lines.length) finishPage();
    }
  }

  function flush() {
    const groups: MeasuredBlock[][] = [];
    waiting.forEach((block, index) => {
      if (index > 0 && waiting[index - 1]!.joinsNext) groups.at(-1)!.push(block);
      else groups.push([block]);
    });
    const heightOf = (group: readonly MeasuredBlock[], last: number) => group.reduce((sum, block, index) => (
      sum + (index === 0 ? 0 : block.gap) + (index === group.length - 1 ? last : block.height)
    ), 0);

    const fits = () => {
      const needed = groups.reduce((sum, group, index) => {
        const last = group.at(-1)!;
        return sum + (index === 0 ? gapOf(group[0]!) : group[0]!.gap)
          + wholeLines(heightOf(group, index === groups.length - 1 ? minimumHeight(last) : last.height));
      }, 0);
      return page.height + needed <= pageHeight + tolerance;
    };
    if (!fits()) finishPage();
    if (!fits()) for (const block of waiting) if (block.notice) block.height = Math.min(block.height, block.notice.compactHeight);
    for (const group of groups) {
      const height = heightOf(group, group.at(-1)!.height);
      const above = Math.max(0, wholeLines(height) - height) * shareAbove;
      group.forEach((block, index) => place(block, index === 0 ? above : 0, index === group.length - 1));
    }
    waiting = [];
  }

  return {
    pages,
    add(block: MeasuredBlock) {
      if (block.startsPage && waiting.length === 0) finishPage();
      const last = waiting.at(-1);
      if (last?.holdsNext) waiting[waiting.length - 1] = hold(last, block);
      else waiting.push({ ...block });
      const { keepWithNext, holdsNext } = waiting.at(-1)!;
      if (!keepWithNext && !holdsNext) flush();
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
      page.fragments.push({
        blockIndex: block.blockIndex, start: 0, end: block.length, isStart: true, isEnd: true, above: 0, below: 0,
        ...(block.notice ? { notice: 'full' } : {}),
      });
      if (page.height >= targetHeight) finishChunk();
    },
    finish() {
      finishChunk();
      return pages;
    },
  };
}

const hasCaptionBelow = (blocks: readonly Block[], index: number) => (
  blocks[index]?.type === 'region' && blocks[index + 1]?.type === 'caption'
);

/** The picture whose caption this is, when the caption comes after it. */
export function pictureAbove(blocks: readonly Block[], index: number): RegionBlock | null {
  const picture = blocks[index - 1];
  return blocks[index]?.type === 'caption' && picture?.type === 'region' ? picture : null;
}

/** Pictures and the caption on either side form one unit, and so do the headings of one chapter. */
export function joinsNext(blocks: readonly Block[], index: number) {
  const block = blocks[index];
  const next = blocks[index + 1];
  return (block?.type === 'heading' && next?.type === 'heading')
    || hasCaptionBelow(blocks, index)
    || (block?.type === 'caption' && next?.type === 'region' && !pictureAbove(blocks, index));
}

/** Headings also stay with their text. */
export function keepsWithNext(blocks: readonly Block[], index: number) {
  return joinsNext(blocks, index) || (blocks[index]?.type === 'heading' && index < blocks.length - 1);
}

/**
 * Whether a region only marks the place where something is missing. A damaged page that gave no
 * text is shown as a picture. After its text, that picture would show the same words again.
 */
export function marksLoss(blocks: readonly Block[], index: number) {
  const block = blocks[index];
  if (block?.type !== 'region' || (block.loss !== 'picture' && block.loss !== 'content')) return false;
  return block.kind !== 'page' || blocks[index - 1]?.sources.at(-1)?.pageIndex === block.sources[0]?.pageIndex;
}

/** Share of the source page that has to stay empty before what follows counts as starting on a new page. */
const emptyShare = 0.1;
/** A page that ends above this was left unfinished even in a document where every page is short. */
const halfEmpty = 0.6;

/** Blocks that the PDF put at the top of a page after leaving the previous one unfinished. */
function pageStarts(blocks: readonly Block[]) {
  const bottoms = new Map<number, number>();
  for (const [index, { sources }] of blocks.entries()) {
    // Its box is the whole page, however little of that was used.
    if (marksLoss(blocks, index)) continue;
    for (const { pageIndex, bbox } of sources) bottoms.set(pageIndex, Math.max(bottoms.get(pageIndex) ?? 0, bbox[3]));
  }
  const sorted = [...bottoms.values()].sort((a, b) => a - b);
  // Most pages end where the text area does. A footnote or a figure may reach lower.
  const usualBottom = sorted[Math.floor((sorted.length - 1) * 0.75)] ?? 1;
  const unfinished = Math.max(usualBottom - emptyShare, halfEmpty);
  return blocks.flatMap((block, index) => {
    const before = blocks[marksLoss(blocks, index - 1) ? index - 2 : index - 1]?.sources.at(-1);
    const first = block.sources[0];
    if (!before || !first || first.pageIndex <= before.pageIndex) return [];
    return before.bbox[3] < unfinished || first.pageIndex > before.pageIndex + 1 ? [index] : [];
  });
}

export function chapterStarts(blocks: readonly Block[]): ReadonlySet<number> {
  return new Set(pageStarts(blocks).filter((index) => blocks[index]?.type === 'heading'));
}

/** Empty space that stands out from ordinary paragraph spacing, in heights of the text around it. */
const clearGap = 1.2;
/** Taller than any line of text, as sideways text is. */
const maxLineHeight = 0.08;

function hasClearGap(before: SourceSpan | undefined, first: SourceSpan | undefined) {
  if (!before || !first || first.pageIndex !== before.pageIndex) return false;
  const height = Math.max(before.bbox[3] - before.bbox[1], first.bbox[3] - first.bbox[1]);
  return height < maxLineHeight && first.bbox[1] - before.bbox[3] > height * clearGap;
}

/** Text that the PDF set apart from the text before it, by empty space or by starting a new page. */
export function setApart(blocks: readonly Block[]): readonly number[] {
  const gaps = blocks.flatMap((block, index) => (hasClearGap(blocks[index - 1]?.sources.at(-1), block.sources[0]) ? [index] : []));
  return [...gaps, ...pageStarts(blocks)];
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

/** Offsets where the text has to be cut so that no range covers only part of a piece. */
function cutsBetween(start: number, end: number, ranges: readonly { start: number; end: number }[]) {
  const cuts = new Set([start, end]);
  for (const range of ranges) {
    if (range.start > start && range.start < end) cuts.add(range.start);
    if (range.end > start && range.end < end) cuts.add(range.end);
  }
  const offsets = [...cuts].sort((a, b) => a - b);
  return offsets.slice(0, -1).map((from, index) => ({ from, to: offsets[index + 1]! }));
}

/** Cuts a fragment's text where highlights begin and end. */
export function splitByHighlights(
  text: string, start: number, end: number, highlights: readonly { id: string; range: TextRange }[],
): TextPart[] {
  return cutsBetween(start, end, highlights.map(({ range }) => range)).map(({ from, to }) => ({
    text: text.slice(from, to),
    start: from,
    highlightIds: highlights.filter(({ range }) => range.start <= from && range.end >= to).map(({ id }) => id),
  }));
}

export function splitByStyles(text: string, start: number, end: number, styles: readonly InlineStyle[]) {
  return cutsBetween(start, end, styles).map(({ from, to }) => ({
    text: text.slice(from, to),
    start: from,
    kinds: [...new Set(styles.filter((style) => style.start <= from && style.end >= to).map(({ kind }) => kind))],
  }));
}

const listMarker = /^(?:[^\p{L}\p{N}\s]|\(?(?:\d{1,3}|\p{L}|[ivx]{1,5})[.)]|\[\d{1,3}\])\s+/iu;

/** Length of a typed bullet or number with its space, or 0 when the source only drew one. */
export const markerLength = (text: string) => listMarker.exec(text)?.[0].length ?? 0;

export function firstTextOffset(blocks: readonly Block[], fragment: Fragment) {
  const block = blocks[fragment.blockIndex];
  if (!block || !isTextBlock(block)) return 0;
  const visible = block.text.slice(fragment.start, fragment.end).search(/\S/);
  return fragment.start + Math.max(0, visible);
}
