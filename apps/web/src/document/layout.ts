import type { InlineRegion, NormBox, RegionBlock, TextRun } from './model.ts';
import {
  areaOf, centerInside, heightOf, median, middleOf, overlap, union, unionAll, widthOf,
} from './geometry.ts';
import type { Box } from './geometry.ts';
import { isRightToLeft, joinLines, joinsWithoutSpace, mirrorBrackets } from './text.ts';

/** One source run placed in the page's reading frame. */
export type Piece = {
  run: TextRun;
  text: string;
  box: Box;
  source: NormBox;
  size: number;
  /** Position among the page's runs. Words of one line follow each other, also when they were recognized. */
  order: number;
  /** The same position when it is the order in which the file draws its text. Recognized text has none. */
  drawn?: number;
  /** The same glyphs painted twice, usually fake bold. Counted but not repeated in the text. */
  duplicate?: boolean;
  /** A large initial set into the first lines of its paragraph. */
  dropCap?: boolean;
};

export type RegionKind = 'figure' | 'table' | 'equation' | 'unknown';
export type Region = {
  kind: RegionKind;
  box: Box;
  pieces: Piece[];
  /** Small enough to stand between the words of a line. */
  inline?: InlineRegion['kind'];
  /** Text of the picture when its pieces alone would not tell it. */
  label?: string;
  loss?: NonNullable<RegionBlock['loss']>;
};

/** Neighbouring pieces on one line without a wide gap, and the small pictures between them. */
export type Segment = { pieces: Piece[]; box: Box; size: number; inline?: Region[] };
export type Row = { segments: Segment[]; box: Box; size: number; text: string; bold: boolean };

export type Element = { box: Box; segment: Segment } | { box: Box; region: Region };
export type Leaf = {
  elements: Element[];
  /** One cell of rows that are read across. It neither continues nor is continued. */
  cell?: true;
};

const wideGap = 1;
const middleX = (box: Box) => (box[0] + box[2]) / 2;

export function verticallyAligned(a: Box, b: Box) {
  return overlap(a[1], a[3], b[1], b[3]) >= Math.min(heightOf(a), heightOf(b)) * 0.5;
}

/** Whether a gap between two neighbours, in either direction of writing, is a space. */
export function needsSpace(before: Piece, after: Piece) {
  const gap = Math.max(after.box[0] - before.box[2], before.box[0] - after.box[2]);
  const size = Math.min(before.size, after.size);
  if (joinsWithoutSpace(before.text.trimEnd(), after.text)) return gap > size * 0.8;
  if (before.run.origin === 'ocr' || after.run.origin === 'ocr') return true;
  return gap > size * 0.13;
}

export function piecesText(pieces: readonly Piece[]) {
  let text = '';
  let previous: Piece | undefined;
  for (const piece of pieces) {
    if (piece.duplicate) continue;
    const separate = previous && !text.endsWith(' ') && !piece.text.startsWith(' ') && needsSpace(previous, piece);
    text += (separate ? ' ' : '') + piece.text;
    previous = piece;
  }
  return text.trim();
}

function sizeOf(pieces: readonly Piece[]) {
  let best = pieces[0]!;
  for (const piece of pieces) if (piece.text.trim().length > best.text.trim().length) best = piece;
  return pieces.length > 2 && pieces.every(({ run }) => run.origin === 'ocr')
    // Word boxes vary with ascenders and descenders, so one word is a poor sample.
    ? median(pieces.map((piece) => piece.size))
    : best.size;
}

/**
 * Pieces that begin where at least three others begin a line of their own, as in a second
 * column. They part the text even where the gutter is hardly wider than a space.
 */
function findColumnStarts(sorted: readonly Piece[]) {
  const digital = sorted.filter(({ drawn, text }) => drawn !== undefined && text.trim());
  const byDrawn = new Map(digital.map((piece) => [piece.drawn!, piece]));
  const opensLine = (piece: Piece) => {
    const before = byDrawn.get(piece.drawn! - 1);
    return !before || !verticallyAligned(before.box, piece.box);
  };
  const standsApart = (piece: Piece) => {
    const before = byDrawn.get(piece.drawn! - 1);
    return !before || !verticallyAligned(before.box, piece.box) || piece.box[0] - before.box[2] > piece.size * wideGap;
  };
  /** With the narrowest gap that parts them from what stands before, in units of their size. */
  const starts = new Map<Piece, number>();
  for (let from = 0; from < digital.length;) {
    let to = from + 1;
    while (digital[to] && digital[to]!.box[0] - digital[from]!.box[0] < 0.5) to += 1;
    const group = digital.slice(from, to);
    const openers = group.filter(opensLine);
    const isColumn = group.length >= 5 && group.filter(standsApart).length >= group.length * 0.8;
    if (isColumn) for (const piece of group) starts.set(piece, 0.6);
    if (openers.length >= 3) for (const piece of openers) starts.set(piece, 0.2);
    from = to;
  }
  return starts;
}

/**
 * Words of a justified line can stand further apart than columns. The file draws them one after
 * the other with equal gaps between words of unequal width, which the cells of a table never have.
 */
function findStretchedWords(pieces: readonly Piece[]) {
  const words = pieces.filter(({ text }) => text.trim()).sort((a, b) => a.order - b.order);
  const gapBefore = (index: number) => {
    const [before, piece] = [words[index - 1], words[index]];
    if (!before || !piece || !verticallyAligned(before.box, piece.box) || Math.abs(before.size - piece.size) > piece.size * 0.1) return null;
    const gap = piece.box[0] - before.box[2];
    return gap > 0 && gap < piece.size * 3 ? gap : null;
  };
  const stretched = new Set<Piece>();
  for (let from = 1; from < words.length;) {
    const gap = gapBefore(from);
    // Boxes around recognized words are a pixel or two off.
    const tolerance = words[from]!.size * (words[from]!.drawn === undefined ? 0.15 : 0.03);
    let to = from + 1;
    if (gap !== null) for (let next = gapBefore(to); next !== null && Math.abs(next - gap) < tolerance; next = gapBefore(to)) to += 1;
    const line = words.slice(from - 1, to);
    const widths = line.map(({ box }) => widthOf(box));
    if (to - from >= 2 && gap! + tolerance > words[from]!.size * wideGap && line.filter(({ text }) => /\p{L}/u.test(text)).length >= line.length * 0.6 &&
      Math.max(...widths) > Math.min(...widths) * 1.3) for (const piece of line.slice(1)) stretched.add(piece);
    from = to;
  }
  return stretched;
}

export function toSegments(pieces: readonly Piece[]): Segment[] {
  const bucketSize = 12;
  const buckets = new Map<number, Segment[]>();
  const segments: Segment[] = [];
  const sorted = [...pieces].sort((a, b) => a.box[0] - b.box[0] || a.box[1] - b.box[1]);
  const columnStarts = findColumnStarts(sorted);
  const stretched = findStretchedWords(sorted);
  for (const piece of sorted) {
    let best: Segment | undefined;
    let bestGap = Infinity;
    const from = Math.floor(piece.box[1] / bucketSize);
    const to = Math.floor(piece.box[3] / bucketSize);
    for (let bucket = from; bucket <= to; bucket += 1) {
      for (const segment of buckets.get(bucket) ?? []) {
        const last = segment.pieces.at(-1)!;
        const small = Math.min(last.size, piece.size);
        if (Math.max(last.size, piece.size) > small * 2 || !verticallyAligned(last.box, piece.box)) continue;
        if (last.text.trim() === piece.text.trim() && Math.abs(last.box[0] - piece.box[0]) < small * 0.2 &&
          Math.abs(last.box[1] - piece.box[1]) < small * 0.2) {
          piece.duplicate = true;
          best = segment;
          bestGap = -Infinity;
          continue;
        }
        const gap = piece.box[0] - last.box[2];
        if (gap < -small * 0.5 || gap > small * (stretched.has(piece) ? 3 : wideGap) || gap > small * (columnStarts.get(piece) ?? Infinity) || Math.abs(gap) >= bestGap) continue;
        best = segment;
        bestGap = Math.abs(gap);
      }
    }
    if (best) {
      best.pieces.push(piece);
      best.box = union(best.box, piece.box);
    } else {
      best = { pieces: [piece], box: piece.box, size: piece.size };
      segments.push(best);
    }
    for (let bucket = from; bucket <= to; bucket += 1) {
      const known = buckets.get(bucket);
      if (!known) buckets.set(bucket, [best]);
      else if (!known.includes(best)) known.push(best);
    }
  }
  for (const segment of segments) segment.size = sizeOf(segment.pieces);
  return segments;
}

export function toRows(segments: readonly Segment[]): Row[] {
  const groups: Segment[][] = [];
  for (const segment of [...segments].sort((a, b) => middleOf(a.box) - middleOf(b.box))) {
    const group = groups.at(-1);
    const anchor = group && group.reduce((a, b) => heightOf(a.box) >= heightOf(b.box) ? a : b);
    if (group && anchor && verticallyAligned(anchor.box, segment.box)) group.push(segment);
    else groups.push([segment]);
  }
  return groups.map((group) => {
    group.sort((a, b) => a.box[0] - b.box[0]);
    if (isRightToLeft(group.map((segment) => piecesText(segment.pieces)).join(' '))) {
      group.reverse();
      for (const segment of group) segment.pieces.sort((a, b) => b.box[0] - a.box[0]);
      // Files often store such lines from left to right, so a space sits on the wrong side of its word.
      const line = group.flatMap(({ pieces }) => pieces);
      for (const piece of line) if (piece.run.origin === 'digital') piece.text = piece.text.trim();
      for (const [index, piece] of line.entries()) {
        const [before, after] = [line[index - 1], line[index + 1]];
        if (piece.run.origin !== 'digital' || /[A-Za-z]/.test(piece.text)) continue;
        piece.text = mirrorBrackets(piece.text, before && !needsSpace(before, piece) ? before.text.slice(-1) : '',
          after && !needsSpace(piece, after) ? after.text.charAt(0) : '');
      }
    }
    const pieces = group.flatMap((segment) => segment.pieces);
    const letters = pieces.reduce((total, { text }) => total + text.trim().length, 0);
    const bold = pieces.reduce((total, { text, run }) => total + (run.bold ? text.trim().length : 0), 0);
    return {
      segments: group,
      box: unionAll(group.map((segment) => segment.box)),
      size: sizeOf(pieces),
      text: joinLines(group.map((segment) => piecesText(segment.pieces))),
      bold: bold >= letters * 0.9,
    };
  });
}

export const isRegion = (element: Element): element is { box: Box; region: Region } => 'region' in element;
export const segmentText = (segment: Segment) => piecesText(segment.pieces);
/** Everything a segment holds, for when it becomes part of a picture. */
export const piecesOf = ({ pieces, inline = [] }: Segment) => [...pieces, ...inline.flatMap((region) => region.pieces)];
/** A tick box or another mark in front of its text. */
export function startsWithMark(segment: Segment) {
  const { pieces, inline = [] } = segment;
  const isRtl = isRightToLeft(segmentText(segment));
  return inline.some(({ inline: kind, box }) => kind === 'mark' &&
    pieces.every((piece) => isRtl ? middleX(box) > middleX(piece.box) : middleX(box) < middleX(piece.box)));
}
/** A row of answers, each with its own box to tick, is a line of text and not a row of a table. */
export const isOptions = ({ segments }: Row) => segments.length > 1 && segments.slice(1).every(startsWithMark);

/** Rows whose cells line up, and that hold short cells instead of sentences. */
export function isTabular(rows: readonly Row[]) {
  const split = rows.filter((row) => row.segments.length >= 2);
  if (split.length < 2 || split.length < rows.length * 0.5) return false;
  const cells = split.flatMap((row) => row.segments.map((segment) => segmentText(segment).length));
  return cells.reduce((total, length) => total + length, 0) / cells.length <= 40;
}

export function isProse(rows: readonly Row[]) {
  const total = rows.reduce((sum, row) => sum + row.text.length, 0);
  const long = rows.filter((row) => row.segments.length === 1 && row.text.split(' ').length >= 5);
  return long.length >= 3 && !isTabular(rows) && long.reduce((sum, row) => sum + row.text.length, 0) >= total * 0.6;
}

export function takeInside<T extends { box: Box }>(items: readonly T[], box: Box, margin = 2) {
  const inside: T[] = [];
  const outside: T[] = [];
  for (const item of items) (centerInside(item.box, box, margin) ? inside : outside).push(item);
  return { inside, outside };
}

export function isThinRule(box: Box) {
  const thickness = Math.min(widthOf(box), heightOf(box));
  const length = Math.max(widthOf(box), heightOf(box));
  // The bar of a fraction can be as short as one digit.
  return (thickness <= 4 && length >= thickness * 8) || (thickness <= 1.5 && length >= thickness * 3);
}

export function joinRegions(a: Region, b: Region): Region {
  const larger = areaOf(a.box) >= areaOf(b.box) ? a : b;
  return { kind: larger.kind, box: union(a.box, b.box), pieces: [...a.pieces, ...b.pieces] };
}
