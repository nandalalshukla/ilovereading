import type { InlineRegion, NormBox, RegionBlock, TextRun } from './model.ts';
import {
  areaOf, centerInside, heightOf, median, middleOf, overlap, union, unionAll, widthOf,
} from './geometry.ts';
import type { Box } from './geometry.ts';
import { isRightToLeft, joinLines, joinsWithoutSpace, listMarker, mirrorBrackets } from './text.ts';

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
  /** Lines of a paragraph that are shown as a picture, so the text around it does not go on past it. */
  isText?: 'prose' | 'code';
};

/** Neighbouring pieces on one line without a wide gap, and the small pictures between them. */
export type Segment = {
  pieces: Piece[]; box: Box; size: number; inline?: Region[];
  /** A term with the first line of its definition. */
  opensEntry?: true;
};
export type Row = { segments: Segment[]; box: Box; size: number; text: string; bold: boolean };

export type RegionElement = {
  box: Box;
  region: Region;
  /** The lines below a picture that go where it goes. */
  caption?: Segment[];
};
export type Element = { box: Box; segment: Segment } | RegionElement;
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

/** The width of an ordinary small letter, which tells the size of recognized words better than their height. */
export function letterWidth(words: readonly Piece[]) {
  const letters = words.reduce((total, { text }) => total + Array.from(text.trim()).reduce((sum, letter) =>
    sum + (/[ijlftr.,:;'’|!]/.test(letter) ? 0.6 : /[\p{Lu}mw—]/u.test(letter) ? 1.45 : 1), 0), 0);
  return { letters, width: words.reduce((total, { box }) => total + widthOf(box), 0) / Math.max(1, letters) };
}

/** The largest type that a good part of the text is set in, because raised numbers can be longer than their word. */
function sizeOf(pieces: readonly Piece[]) {
  const lengths = new Map<number, number>();
  for (const { size, text } of pieces) lengths.set(size, (lengths.get(size) ?? 0) + text.trim().length);
  const most = Math.max(...lengths.values());
  return Math.max(...[...lengths].filter(([, length]) => length >= most * 0.3).map(([size]) => size));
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

/** A sentence space of an old book, in units of the type size. */
const widestSpace = 3;
/** Fewer lines that leave the same gap are a chance. */
const linesOfGutter = 3;
/** What a gutter as narrow as a space needs to be told from one, in units of the type size and in lines. */
const narrowestGutter = 0.4;
const linesOfNarrowGutter = 6;

/**
 * Tells whether the wide white space between two neighbours of one line is only a space. It is
 * one when the file, or the recognition, goes on there and the lines around do not leave the same
 * strip free. A gutter shows in several lines, or where they begin at the same edge.
 */
function makeSpaceJudge(pieces: readonly Piece[]) {
  const printed = pieces.filter(({ text, duplicate }) => text.trim() && !duplicate).sort((a, b) => a.order - b.order);
  const rank = new Map(printed.map((piece, index) => [piece, index]));
  const byHeight = [...printed].sort((a, b) => middleOf(a.box) - middleOf(b.box));
  const heights = byHeight.map(({ box }) => middleOf(box));
  const indexAt = (y: number) => {
    let [low, high] = [0, heights.length];
    while (low < high) {
      const half = (low + high) >> 1;
      if (heights[half]! < y) low = half + 1;
      else high = half;
    }
    return low;
  };

  const lineAt = (y: number, size: number) => byHeight.slice(indexAt(y - size * 0.45), indexAt(y + size * 0.45));
  /** How many lines above or below leave the strip free, and whether they lie between lines of one paragraph. */
  const followStrip = (from: Box, size: number, gap: readonly [number, number], step: 1 | -1) => {
    let [left, right] = gap;
    let count = 0;
    let inText = false;
    const endOf = (line: readonly Piece[]) => Math.max(...line.map(({ box }) => box[2]));
    const end = endOf(lineAt(middleOf(from), size));
    let y = middleOf(from);
    for (let steps = 0; steps < 8 && count < linesOfGutter - 1; steps += 1) {
      const nearest = step > 0 ? byHeight[indexAt(y + size * 0.6)] : byHeight[indexAt(y - size * 0.6) - 1];
      if (!nearest || Math.abs(middleOf(nearest.box) - y) > size * 3.2) break;
      const isClose = Math.abs(middleOf(nearest.box) - y) < size * 2;
      y = middleOf(nearest.box);
      const line = lineAt(y, size);
      const center = (left + right) / 2;
      const before = line.filter(({ box }) => box[2] <= center);
      const after = line.filter(({ box }) => box[0] >= center);
      const start = Math.min(...after.map(({ box }) => box[0]));
      const [nextLeft, nextRight] = [Math.max(left, ...before.map(({ box }) => box[2])), Math.min(right, start)];
      if (before.length + after.length < line.length || nextRight - nextLeft < size * 0.6) {
        inText = isClose && Math.abs(endOf(line) - end) < size * 0.4;
        break;
      }
      if (before.length > 0 && after.length > 0) {
        [left, right] = [nextLeft, nextRight];
        count += 1;
      } else if (after.length > 0 && Math.abs(start - gap[1]) < size * 0.3) count += 1;
    }
    return { count, inText };
  };

  const gapBefore = (piece: Piece | undefined, before: Piece | undefined) => {
    if (!before || !piece || !verticallyAligned(before.box, piece.box) || Math.abs(before.size - piece.size) > piece.size * 0.1) return null;
    return piece.box[0] - before.box[2];
  };
  /** Words stretched to the margin have equal gaps although their widths differ, which cells of a table never have. */
  const isStretched = (from: number, gap: number, size: number) => {
    const tolerance = size * (printed[from]!.drawn === undefined ? 0.15 : 0.03);
    const isAlike = (index: number) => Math.abs((gapBefore(printed[index], printed[index - 1]) ?? NaN) - gap) < tolerance;
    let [first, last] = [from, from];
    while (isAlike(first - 1)) first -= 1;
    while (isAlike(last + 1)) last += 1;
    const line = printed.slice(first - 1, last + 1);
    const widths = line.map(({ box }) => widthOf(box));
    return line.length >= 3 && line.filter(({ text }) => /\p{L}/u.test(text)).length >= line.length * 0.6 && Math.max(...widths) > Math.min(...widths) * 1.3;
  };

  const isNext = (before: Piece, after: Piece) => Math.abs((rank.get(after) ?? NaN) - (rank.get(before) ?? NaN)) === 1;
  const isSpace = (before: Piece, after: Piece) => {
    const size = Math.min(before.size, after.size);
    const gap = after.box[0] - before.box[2];
    const at = rank.get(after)!;
    if (gap > size * widestSpace) return false;
    // Some files draw all bullets after the text of the page.
    if (/^[•◦▪▸‣●○■□]$/.test(before.text.trim())) return true;
    if (!isNext(before, after)) return false;
    if (listMarker.test(before.text.trim()) || (at > rank.get(before)! && isStretched(at, gap, size))) return true;
    const strip = [before.box[2], after.box[0]] as const;
    const [above, below] = [followStrip(before.box, size, strip, -1), followStrip(before.box, size, strip, 1)];
    return above.count + below.count < linesOfGutter - 1 || (above.inText && below.inText);
  };

  /** How far the last words of a line reach back to the left without a wide gap. */
  const widthAtEnd = (line: readonly Piece[], size: number) => {
    const end = Math.max(...line.map(({ box }) => box[2]));
    let from = end;
    for (const { box } of [...line].sort((a, b) => b.box[2] - a.box[2])) {
      if (from - box[2] > size) break;
      from = Math.min(from, box[0]);
    }
    return end - from;
  };
  /**
   * Whether a gap no wider than a space parts two columns. The recognition may have read across
   * them, but no words of one text leave the same strip free and begin at its edge in so many lines.
   */
  const isGutter = (before: Piece, after: Piece) => {
    const size = Math.min(before.size, after.size);
    let [left, right] = [before.box[2], after.box[0]];
    // In other files, the order in which the text was drawn shows where columns begin.
    if (before.run.origin !== 'ocr' || after.run.origin !== 'ocr' || right - left < size * narrowestGutter || listMarker.test(before.text.trim())) return false;
    /** Where the lines right of the gap begin. The first line of a paragraph can be indented. */
    const edges = [right];
    let broken = 0;
    const isFound = () => {
      const edge = Math.min(...edges);
      return edges.filter((start) => start - edge < size * 0.3).length >= linesOfNarrowGutter + broken * 2;
    };
    for (const step of [-1, 1]) {
      let y = middleOf(before.box);
      for (let steps = 0; steps < 16 && !isFound(); steps += 1) {
        const nearest = step > 0 ? byHeight[indexAt(y + size * 0.6)] : byHeight[indexAt(y - size * 0.6) - 1];
        if (!nearest || Math.abs(middleOf(nearest.box) - y) > size * 3.2) break;
        y = middleOf(nearest.box);
        const line = lineAt(y, size);
        // Of the white space left so far, the widest part that this line leaves free as well.
        let [end, next] = [left, left];
        let reach = left;
        for (const start of [...line.filter(({ box }) => box[2] > left && box[0] < right).sort((a, b) => a.box[0] - b.box[0]).map(({ box }) => box), null]) {
          const free = Math.min(right, start?.[0] ?? right);
          if (free - reach > next - end) [end, next] = [reach, free];
          reach = Math.max(reach, start?.[2] ?? right);
        }
        if (next - end < size * narrowestGutter) {
          // Recognition can put the end of one column and the start of the next into one word.
          broken += 1;
          if (broken > 2) break;
          continue;
        }
        const ends = line.filter(({ box }) => box[2] <= end + 0.01);
        const start = Math.min(...line.filter(({ box }) => box[0] >= next - 0.01).map(({ box }) => box[0]));
        if (start - end < size * 4 && widthAtEnd(ends, size) >= size * 6) {
          [left, right] = [end, next];
          edges.push(start);
        }
      }
    }
    return isFound();
  };
  return { isNext, isSpace, isGutter };
}

/** Small type that touches the word it belongs to, however far it is raised or lowered. */
const isAttached = (a: Piece, b: Piece) => Math.min(a.size, b.size) < Math.max(a.size, b.size) * 0.8 &&
  Math.abs(b.box[0] - a.box[2]) < Math.max(a.size, b.size) * 0.2 &&
  overlap(a.box[1], a.box[3], b.box[1], b.box[3]) > Math.min(heightOf(a.box), heightOf(b.box)) * 0.2;

/** Small type above and below the same place, such as both bounds of a value. */
const isStacked = (a: Piece, b: Piece) => Math.abs(a.box[3] - b.box[3]) > Math.min(a.size, b.size) * 0.3 &&
  a.run.origin === 'digital' && b.run.origin === 'digital';

/** Puts what stands raised before what stands lowered at the same place. */
function orderScripts(segment: Segment) {
  const main = segment.pieces.filter(({ size }) => size >= segment.size * 0.95);
  const base = median(main.map(({ box }) => box[3]));
  const levelOf = ({ box, size }: Piece) => size > segment.size * 0.85 ? 0 : Math.sign(Math.round((box[3] - base) / segment.size * 5));
  for (let from = 0; from < segment.pieces.length; from += 1) {
    let to = from;
    while (segment.pieces[to] && levelOf(segment.pieces[to]!) !== 0) to += 1;
    if (to - from < 2) continue;
    segment.pieces.splice(from, to - from, ...segment.pieces.slice(from, to).sort((a, b) => levelOf(a) - levelOf(b)));
    from = to;
  }
}

/** A page is put into lines several times, first with all of its text, which shows its gutters best. */
const knownGutters = new WeakMap<Piece, Map<Piece, boolean>>();

export function toSegments(pieces: readonly Piece[]): Segment[] {
  const bucketSize = 12;
  const buckets = new Map<number, Segment[]>();
  const segments: Segment[] = [];
  const sorted = [...pieces].sort((a, b) => a.box[0] - b.box[0] || a.box[1] - b.box[1]);
  const columnStarts = findColumnStarts(sorted);
  const { isNext, isSpace, isGutter } = makeSpaceJudge(sorted);
  for (const piece of sorted) {
    let best: Segment | undefined;
    let bestGap = Infinity;
    const from = Math.floor(piece.box[1] / bucketSize);
    const to = Math.floor(piece.box[3] / bucketSize);
    for (let bucket = from; bucket <= to; bucket += 1) {
      for (const segment of buckets.get(bucket) ?? []) {
        const near = segment.pieces.slice(-6).filter((other) => (verticallyAligned(other.box, piece.box) || isAttached(other, piece)) &&
          Math.max(other.size, piece.size) <= Math.min(other.size, piece.size) * 2);
        const last = near.reduce<Piece | undefined>((a, b) => a && a.box[2] >= b.box[2] ? a : b, undefined);
        if (!last) continue;
        // After a raised number, the line goes on in the size it had before.
        const goesOn = near.some((other) => Math.abs(other.size - piece.size) < piece.size * 0.1);
        const small = goesOn ? piece.size : Math.min(last.size, piece.size);
        if (near.some((other) => other.text.trim() === piece.text.trim() && Math.abs(other.box[0] - piece.box[0]) < small * 0.2 &&
          Math.abs(other.box[1] - piece.box[1]) < small * 0.2)) {
          piece.duplicate = true;
          best = segment;
          bestGap = -Infinity;
          continue;
        }
        const gap = piece.box[0] - last.box[2];
        // Recognition reads the words of a line one after the other, so any others are a line beside it.
        const usual = piece.run.origin === 'ocr' && last.run.origin === 'ocr' && !isNext(last, piece) ? 0.3 : wideGap;
        // The items of a list also begin at one edge, but behind their bullets.
        const columnGap = listMarker.test(last.text.trim()) ? undefined : columnStarts.get(piece);
        const reach = small * Math.min(usual, columnGap ?? Infinity);
        if ((gap < -small * 0.5 && !isStacked(last, piece)) || Math.abs(gap) >= bestGap || (gap > reach && (columnGap !== undefined || !isSpace(last, piece)))) continue;
        let gutters = knownGutters.get(piece);
        if (!gutters) knownGutters.set(piece, gutters = new Map());
        if (!gutters.has(last)) gutters.set(last, isGutter(last, piece));
        if (gutters.get(last)) continue;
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
  for (const segment of segments) {
    segment.size = sizeOf(segment.pieces);
    orderScripts(segment);
  }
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

export const isRegion = (element: Element): element is RegionElement => 'region' in element;
export const elementPieces = (element: Element) => isRegion(element)
  ? [...element.region.pieces, ...(element.caption ?? []).flatMap(piecesOf)]
  : piecesOf(element.segment);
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

/**
 * Lines of text that go on from one to the next, also where several columns stand side by side.
 * A table or a drawing holds names, numbers and phrases of their own.
 */
export function goesOnAsText(rows: readonly Row[]) {
  const lines = rows.flatMap(({ segments }) => segments.map(segmentText)).filter((text) => /\p{L}/u.test(text));
  const later = lines.filter((text) => /^\p{Ll}/u.test(text) && text.length >= 12);
  return lines.length >= 12 && later.length >= lines.length * 0.35 && later.reduce((total, { length }) => total + length, 0) >= later.length * 20;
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
