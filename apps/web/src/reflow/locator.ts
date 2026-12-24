import { isTextBlock } from '../document/model';
import type { Block, Locator, NormBox, ReflowDocument, SourceSpan, TextBlock, TextRange } from '../document/model';

/** Enough text on each side to tell repeated phrases apart. */
const contextLength = 32;
/** Context nearest the quote that must still match on both sides after an edit further away. */
const nearContextLength = 12;
const positionLength = 48;

export type Resolution =
  | { status: 'verified' | 'moved'; ranges: TextRange[] }
  | { status: 'unresolved' };

type TextIndex = {
  /** All text blocks joined with a line break, which no range may point at. */
  text: string;
  blocks: { block: TextBlock; start: number }[];
  blockById: Map<string, Block>;
  positionById: Map<string, number>;
};

const indexes = new WeakMap<ReflowDocument, TextIndex>();

function textIndex(document: ReflowDocument): TextIndex {
  const existing = indexes.get(document);
  if (existing) return existing;
  const blocks: TextIndex['blocks'] = [];
  const parts: string[] = [];
  const positionById = new Map<string, number>();
  let length = 0;
  for (const block of document.blocks) {
    if (!isTextBlock(block)) continue;
    positionById.set(block.id, blocks.length);
    blocks.push({ block, start: length });
    parts.push(block.text);
    length += block.text.length + 1;
  }
  const index = {
    text: parts.join('\n'),
    blocks,
    blockById: new Map(document.blocks.map((block) => [block.id, block])),
    positionById,
  };
  indexes.set(document, index);
  return index;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Moves an offset off the middle of a surrogate pair, combining sequence or emoji. */
export function snapToGrapheme(text: string, offset: number, direction: 'back' | 'forward') {
  const clamped = Math.min(Math.max(0, offset), text.length);
  if (clamped === 0 || clamped === text.length) return clamped;
  const segment = graphemes.segment(text).containing(clamped);
  if (!segment || segment.index === clamped) return clamped;
  return direction === 'back' ? segment.index : segment.index + segment.segment.length;
}

export function wordRanges(text: string, from: number, to: number) {
  const ranges: { start: number; end: number }[] = [];
  for (const { index, segment, isWordLike } of words.segment(text.slice(from, to))) {
    if (isWordLike) ranges.push({ start: from + index, end: from + index + segment.length });
  }
  return ranges;
}

/** Snaps to whole graphemes, drops surrounding white space and checks document order. */
export function normalizeRanges(document: ReflowDocument, ranges: readonly TextRange[]): TextRange[] | null {
  const { blockById, positionById } = textIndex(document);
  const result: TextRange[] = [];
  for (const range of ranges) {
    const block = blockById.get(range.blockId);
    if (!block || !isTextBlock(block)) return null;
    let start = snapToGrapheme(block.text, range.start, 'back');
    let end = snapToGrapheme(block.text, range.end, 'forward');
    while (start < end && /\s/.test(block.text.charAt(start))) start += 1;
    while (end > start && /\s/.test(block.text.charAt(end - 1))) end -= 1;
    if (start === end) continue;
    const previous = result.at(-1);
    if (previous?.blockId === block.id && start >= previous.end
      && !block.text.slice(previous.end, start).trim()) {
      previous.end = end;
      continue;
    }
    result.push({ blockId: block.id, start, end });
  }
  if (result.length === 0) return null;
  for (let index = 1; index < result.length; index += 1) {
    const before = result[index - 1]!;
    const after = result[index]!;
    // A gap would make the quote describe text that the ranges do not cover.
    if (positionById.get(after.blockId) !== positionById.get(before.blockId)! + 1) return null;
    const block = blockById.get(before.blockId) as TextBlock;
    const next = blockById.get(after.blockId) as TextBlock;
    if (block.text.slice(before.end).trim() || next.text.slice(0, after.start).trim()) return null;
  }
  return result;
}

function globalSpan(index: TextIndex, ranges: readonly TextRange[]) {
  const first = ranges[0];
  const last = ranges.at(-1);
  if (!first || !last) return null;
  const from = index.blocks[index.positionById.get(first.blockId) ?? -1];
  const to = index.blocks[index.positionById.get(last.blockId) ?? -1];
  if (!from || !to) return null;
  if (first.start < 0 || last.end > to.block.text.length) return null;
  const start = from.start + first.start;
  const end = to.start + last.end;
  return end >= start ? { start, end } : null;
}

export function quoteText(document: ReflowDocument, ranges: readonly TextRange[], separator = '\n') {
  const { blockById } = textIndex(document);
  return ranges.map(({ blockId, start, end }) => {
    const block = blockById.get(blockId);
    return block && isTextBlock(block) ? block.text.slice(start, end) : '';
  }).join(separator);
}

/** Part of a line box. Runs carry no per-glyph widths, so the split inside a run is an estimate. */
function boxForOverlap(span: SourceSpan, start: number, end: number, text: string): NormBox {
  const [xMin, yMin, xMax, yMax] = span.bbox;
  const from = Math.max(start, span.start);
  const to = Math.min(end, span.end);
  if (from === span.start && to === span.end) return span.bbox;
  // Vertical or right-to-left runs do not advance along +x here, so keep the whole run.
  const spanText = text.slice(span.start, span.end);
  if (xMax - xMin <= yMax - yMin || /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(spanText)) return span.bbox;
  const total = advance(spanText) || 1;
  const width = xMax - xMin;
  const left = xMin + width * (advance(text.slice(span.start, from)) / total);
  const right = xMin + width * (advance(text.slice(span.start, to)) / total);
  return [left, yMin, right, yMax];
}

/** Rough proportional advance, closer than counting characters when a line mixes i and m. */
function advance(text: string) {
  let sum = 0;
  for (const character of text) {
    if (/[ijlt.,;:'’!|I()[\]f\s]/.test(character)) sum += 0.3;
    else if (/[mwMW—]/.test(character)) sum += 0.85;
    else if (/[A-Z]/.test(character)) sum += 0.7;
    else sum += 0.52;
  }
  return sum;
}

export function sourceBoxes(document: ReflowDocument, ranges: readonly TextRange[]): Locator['source'] {
  const { blockById } = textIndex(document);
  const pages = new Map<number, NormBox[]>();
  for (const { blockId, start, end } of ranges) {
    const block = blockById.get(blockId);
    if (!block) continue;
    for (const span of block.sources) {
      const box = isTextBlock(block)
        ? span.start < end && span.end > start && boxForOverlap(span, start, end, block.text)
        : span.bbox;
      if (!box) continue;
      const boxes = pages.get(span.pageIndex);
      if (boxes) boxes.push(box);
      else pages.set(span.pageIndex, [box]);
    }
  }
  return [...pages].map(([pageIndex, boxes]) => ({ pageIndex, boxes }));
}

export function createLocator(document: ReflowDocument, input: readonly TextRange[]): Locator | null {
  const ranges = normalizeRanges(document, input);
  if (!ranges) return null;
  const index = textIndex(document);
  const span = globalSpan(index, ranges);
  if (!span) return null;
  const { text } = index;
  return {
    revisionId: document.revisionId,
    ranges,
    quote: {
      exact: quoteText(document, ranges),
      prefix: text.slice(snapToGrapheme(text, span.start - contextLength, 'back'), span.start),
      suffix: text.slice(span.end, snapToGrapheme(text, span.end + contextLength, 'forward')),
    },
    source: sourceBoxes(document, ranges),
  };
}

/** Reading position: the first words at a place, or the region block itself. */
export function createPosition(document: ReflowDocument, blockId: string, offset: number): Locator | null {
  const block = textIndex(document).blockById.get(blockId);
  if (!block) return null;
  if (isTextBlock(block)) {
    return createLocator(document, [{ blockId, start: offset, end: Math.min(offset + positionLength, block.text.length) }]);
  }
  const ranges = [{ blockId, start: 0, end: 0 }];
  return {
    revisionId: document.revisionId,
    ranges,
    quote: { exact: '', prefix: '', suffix: '' },
    source: sourceBoxes(document, ranges),
  };
}

/** An empty or short side means the quote was next to the start or end of the document. */
function matchesContext(text: string, start: number, end: number, quote: Locator['quote'], length: number) {
  const prefix = quote.prefix.slice(-length);
  const suffix = quote.suffix.slice(0, length);
  return text.startsWith(prefix, start - prefix.length)
    && (prefix.length === length || start === prefix.length)
    && text.startsWith(suffix, end)
    && (suffix.length === length || end + suffix.length === text.length);
}

function rangesFromSpan(index: TextIndex, start: number, end: number): TextRange[] {
  let low = 0;
  let high = index.blocks.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (index.blocks[middle]!.start <= start) low = middle;
    else high = middle - 1;
  }
  const ranges: TextRange[] = [];
  for (let position = low; position < index.blocks.length; position += 1) {
    const { block, start: blockStart } = index.blocks[position]!;
    if (blockStart >= end) break;
    const from = Math.max(0, start - blockStart);
    const to = Math.min(block.text.length, end - blockStart);
    if (to > from) ranges.push({ blockId: block.id, start: from, end: to });
  }
  return ranges;
}

function sameRegion(block: Block, locator: Locator) {
  const box = block.sources[0];
  const saved = locator.source[0];
  const savedBox = saved?.boxes[0];
  return box !== undefined && savedBox !== undefined && box.pageIndex === saved?.pageIndex
    && box.bbox.every((value, side) => Math.abs(value - savedBox[side]!) < 0.005);
}

/**
 * Finds a locator in a document, or reports that it cannot be placed. A quote is accepted
 * only with matching text on both sides, so a repeated phrase never gets another's highlight.
 */
export function resolveLocator(document: ReflowDocument, locator: Locator): Resolution {
  const index = textIndex(document);
  const { exact } = locator.quote;
  if (!exact) {
    const range = locator.ranges[0];
    const block = range && index.blockById.get(range.blockId);
    if (range && block && !isTextBlock(block) && sameRegion(block, locator)) {
      return { status: 'verified', ranges: [range] };
    }
    const matches = document.blocks.filter((candidate) => !isTextBlock(candidate) && sameRegion(candidate, locator));
    return matches.length === 1
      ? { status: 'moved', ranges: [{ blockId: matches[0]!.id, start: 0, end: 0 }] }
      : { status: 'unresolved' };
  }

  const span = globalSpan(index, locator.ranges);
  if (span && index.text.slice(span.start, span.end) === exact
    && quoteText(document, locator.ranges) === exact
    && matchesContext(index.text, span.start, span.end, locator.quote, contextLength)) {
    return { status: 'verified', ranges: locator.ranges };
  }

  const occurrences: number[] = [];
  for (let at = index.text.indexOf(exact); at !== -1; at = index.text.indexOf(exact, at + 1)) occurrences.push(at);
  for (const length of [contextLength, nearContextLength]) {
    const matches = occurrences.filter((at) => matchesContext(index.text, at, at + exact.length, locator.quote, length));
    if (matches.length === 1) {
      const start = matches[0]!;
      return { status: 'moved', ranges: rangesFromSpan(index, start, start + exact.length) };
    }
    if (matches.length > 1) return { status: 'unresolved' };
  }
  return { status: 'unresolved' };
}

/** Zero-based source page for a text offset, or null when the block carries no spans. */
export function sourcePageAt(block: Block, offset: number): number | null {
  const span = block.sources.find(({ end }) => end > offset) ?? block.sources.at(-1);
  return span?.pageIndex ?? null;
}

/** Source pages that text on screen comes from, first to last. Null when there is none. */
export function sourcePagesOf(
  blocks: readonly Block[], shown: readonly { blockIndex: number; start: number; end: number }[],
): number[] | null {
  const pages = shown.flatMap(({ blockIndex, start, end }) => {
    const spans = blocks[blockIndex]?.sources ?? [];
    return spans.filter((span) => (span.end === span.start ? true : span.start < end && span.end > start)).map(({ pageIndex }) => pageIndex);
  });
  return pages.length > 0 ? [...new Set(pages)].sort((a, b) => a - b) : null;
}
