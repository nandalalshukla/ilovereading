import type { NormBox, TextRun } from './model.ts';
import {
  areaOf, centerInside, heightOf, median, middleOf, overlap, union, unionAll, widthOf,
} from './geometry.ts';
import type { Box } from './geometry.ts';
import { endsSentence, isRightToLeft, joinLines, joinsWithoutSpace, listMarker } from './text.ts';

/** One source run placed in the page's reading frame. */
export type Piece = {
  run: TextRun;
  text: string;
  box: Box;
  source: NormBox;
  size: number;
  /** The same glyphs painted twice, usually fake bold. Counted but not repeated in the text. */
  duplicate?: boolean;
  /** A large initial set into the first lines of its paragraph. */
  dropCap?: boolean;
};

/** Neighbouring pieces on one line without a wide gap. */
export type Segment = { pieces: Piece[]; box: Box; size: number };
export type Row = { segments: Segment[]; box: Box; size: number; text: string; bold: boolean };

export type RegionKind = 'figure' | 'table' | 'equation' | 'unknown';
export type Region = {
  kind: RegionKind;
  box: Box;
  pieces: Piece[];
  /** Stands between words of a line, such as an icon or a fraction. */
  inline?: true;
};

export type Element = { box: Box; segment: Segment } | { box: Box; region: Region };
export type Leaf = {
  elements: Element[];
  /** One cell of rows that are read across. It neither continues nor is continued. */
  cell?: true;
};

const wideGap = 1;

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

export function toSegments(pieces: readonly Piece[]): Segment[] {
  const bucketSize = 12;
  const buckets = new Map<number, Segment[]>();
  const segments: Segment[] = [];
  const sorted = [...pieces].sort((a, b) => a.box[0] - b.box[0] || a.box[1] - b.box[1]);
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
        if (gap < -small * 0.5 || gap > small * wideGap || Math.abs(gap) >= bestGap) continue;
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
      for (const piece of group.flatMap(({ pieces }) => pieces)) if (piece.run.origin === 'digital') piece.text = piece.text.trim();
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

type Band = { elements: Element[]; spanning: boolean; rows: PairedRows | null };
type Gutter = { x: number; facing: number; bands: Band[] };

/** How many text lines an element stands for when judging whether two columns face each other. */
function weightOf(element: Element, lineHeight: number) {
  return isRegion(element) && !element.region.inline ? Math.min(10, Math.max(1, Math.round(heightOf(element.box) / lineHeight))) : 1;
}

type Line = { box: Box; size: number; text: string; cells: number };

function linesOf(elements: readonly Element[]): Line[] {
  return toRows(elements.flatMap((element) => isRegion(element) ? [] : [element.segment]))
    .map(({ box, size, text, segments }) => ({ box, size, text, cells: segments.length }));
}

const pitchesOf = (lines: readonly Line[]) => lines.slice(1).map((line, index) => middleOf(line.box) - middleOf(lines[index]!.box));

const usualPitch = (lines: readonly Line[]) => {
  const pitches = pitchesOf(lines).sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length * 0.2)] ?? Infinity;
};

/** First lines of the blocks that extra space sets apart. */
function blockStarts(lines: readonly Line[], usual: number) {
  const pitches = pitchesOf(lines);
  return lines.filter((_, index) => index === 0 || pitches[index - 1]! > usual * 1.3);
}

/** Short names, keys or labels, each on a line of its own instead of running on. */
function isLabelColumn(lines: readonly Line[], texts: readonly Line[]) {
  // Labels in small letters look like the middle of a sentence unless their texts are longer.
  const inner = texts.length >= lines.length * 1.5 ? 0 : lines.filter(({ text }) => /^\p{Ll}/u.test(text)).length;
  const markers = lines.filter(({ text }) => listMarker.test(text) || !/\p{L}{2}/u.test(text)).length;
  return inner <= lines.length * 0.25 && markers <= lines.length * 0.25 &&
    lines.reduce((total, { text }) => total + text.length, 0) / lines.length <= 40;
}

type PairedRows = { tops: number[]; short: boolean };

/** Whether a line begins an entry instead of going on with the one above it. */
function opensEntry(lines: readonly Line[], index: number, edge: number, usual: number) {
  const line = lines[index]!;
  const before = lines[index - 1];
  if (!before || middleOf(line.box) - middleOf(before.box) > usual * 1.3) return true;
  const firstWord = line.text.split(' ', 1)[0]!.length / line.text.length * widthOf(line.box);
  return before.box[2] + firstWord + before.size * 0.8 < edge || (endsSentence(before.text) && !/^\p{Ll}/u.test(line.text));
}

/** The first lines of cells that extra space sets apart, or none when they may as well be paragraphs. */
function cellStarts(lines: readonly Line[], usual: number, lineHeight: number) {
  const starts = blockStarts(lines, usual);
  const gaps = starts.slice(1).map((line) => line.box[1] - lines[lines.indexOf(line) - 1]!.box[3]);
  // Rows leave uneven space below the shorter cell. Paragraphs in columns are spaced evenly.
  const uneven = Math.max(...gaps) - Math.min(...gaps) > lineHeight * 0.6;
  // A column that starts in the middle of a sentence goes on from the one before it.
  const continues = starts.some(({ text }) => /^\p{Ll}/u.test(text));
  return uneven || (starts.length >= 4 && !continues) ? starts : [];
}

/**
 * Rows that must be read across, such as a term with its definition or two languages side
 * by side. Facing columns of prose also share lines, so the entries have to start together.
 */
function pairRows(left: readonly Element[], right: readonly Element[], lineHeight: number): PairedRows | null {
  const sides = [linesOf(left), linesOf(right)] as const;
  if (sides.some((lines) => lines.length < 3)) return null;
  // One side may have a single line in every row, so its own spacing says nothing.
  const usual = Math.min(...sides.map(usualPitch));
  const keySets = ([[sides[0], sides[1]], [sides[1], sides[0]]] as const).flatMap(([lines, texts]) => [
    { lines, texts, starts: isLabelColumn(lines, texts) ? lines : [] },
    { lines, texts, starts: cellStarts(lines, usual, lineHeight) },
  ]);
  for (const { lines, texts, starts } of keySets) {
    const edge = Math.max(...texts.map(({ box }) => box[2]));
    const pairs = starts.flatMap((key) => {
      const index = texts.findIndex((text) => Math.abs(middleOf(key.box) - middleOf(text.box)) < lineHeight * 0.35);
      return index < 0 ? [] : [{ top: Math.min(key.box[1], texts[index]!.box[1]), opens: opensEntry(texts, index, edge, usual) }];
    });
    if (pairs.length < 3 || pairs.length < starts.length * 0.8) continue;
    if (pairs.filter(({ opens }) => opens).length < pairs.length * 0.8) continue;
    const average = texts.reduce((total, { text }) => total + text.length, 0) / texts.length;
    return {
      tops: pairs.map(({ top }) => top),
      short: starts.length === lines.length && average <= 40 && pairs.length >= texts.length * 0.8,
    };
  }
  return null;
}

function splitAt(elements: readonly Element[], x: number, lineHeight: number): Gutter | null {
  const crosses = ({ box }: Element) => box[0] < x - 1 && box[2] > x + 1;
  const isLeft = ({ box }: Element) => box[2] <= x + 1;
  const sorted = [...elements].sort((a, b) => a.box[1] - b.box[1]);

  // Alternating runs of spanning content and side-by-side content, top to bottom.
  const groups: Element[][] = [[]];
  let spanning: Element | undefined;
  for (const element of sorted) {
    if (crosses(element)) {
      if (!spanning) groups.push([]);
      groups.at(-1)!.push(element);
      spanning = element;
      continue;
    }
    // The short last line of a spanning paragraph does not reach the gutter.
    const continues = spanning && !isRegion(element) && !isRegion(spanning) &&
      Math.abs(element.segment.size - spanning.segment.size) < 0.6 &&
      element.box[1] - spanning.box[1] < lineHeight * 1.5 &&
      element.box[0] >= spanning.box[0] - element.segment.size &&
      !sorted.some((other) => other !== element && !crosses(other) &&
        isLeft(other) !== isLeft(element) && verticallyAligned(other.box, element.box));
    if (continues) {
      groups.at(-1)!.push(element);
      spanning = element;
      continue;
    }
    if (spanning) groups.push([]);
    spanning = undefined;
    groups.at(-1)!.push(element);
  }

  let facing = 0;
  let leftEdge = -Infinity;
  let rightEdge = Infinity;
  const texts: [string[], string[]] = [[], []];
  const bands: Band[] = [];
  for (const group of groups) {
    if (group.length === 0) continue;
    const band: Band = { elements: group, spanning: group.some(crosses), rows: null };
    bands.push(band);
    if (band.spanning) continue;
    const sides: [Element[], Element[]] = [group.filter(isLeft), group.filter((element) => !isLeft(element))];
    if (sides.some((side) => side.length === 0)) continue;
    const [left, right] = sides.map((side) => unionAll(side.map(({ box }) => box))) as [Box, Box];
    if (overlap(left[1], left[3], right[1], right[3]) <= 0) continue;
    band.rows = pairRows(...sides, lineHeight);
    // Short cells on both sides are a table, which is recognized row by row.
    if (band.rows?.short) return null;
    const [leftWeight, rightWeight] = sides.map((side) =>
      side.reduce((total, element) => total + weightOf(element, lineHeight), 0)) as [number, number];
    facing += Math.min(leftWeight, rightWeight);
    leftEdge = Math.max(leftEdge, left[2]);
    rightEdge = Math.min(rightEdge, right[0]);
    for (const [index, side] of sides.entries()) {
      for (const element of side) if (!isRegion(element)) texts[index]!.push(segmentText(element.segment));
    }
  }
  // Prose columns, not table cells, list numbers or contents-page numbers.
  const isColumn = (lines: string[]) => lines.length >= 2 && lines.join('').length / lines.length >= 10;
  const paired = bands.some(({ rows }) => rows);
  if (facing < 3 || rightEdge - leftEdge < lineHeight * 0.45 || !(paired || texts.every(isColumn))) return null;
  return { x, facing, bands };
}

function findGutter(elements: readonly Element[]): Gutter | null {
  const segments = elements.flatMap((element) => isRegion(element) ? [] : [element.segment]);
  if (segments.length < 4) return null;
  const lineHeight = median(segments.map((segment) => segment.size)) * 1.2;
  const starts = new Map<number, { left: number; count: number }>();
  for (const { box } of segments) {
    const key = Math.round(box[0] / 2);
    const known = starts.get(key);
    starts.set(key, { left: Math.min(box[0], known?.left ?? Infinity), count: (known?.count ?? 0) + 1 });
  }
  const candidates = [...starts].sort(([a, { count: first }], [b, { count: second }]) => second - first || a - b).slice(0, 24);
  let best: Gutter | null = null;
  for (const [, { left }] of candidates) {
    const gutter = splitAt(elements, left - 1.5, lineHeight);
    if (gutter && (!best || gutter.facing > best.facing)) best = gutter;
  }
  return best;
}

/** Cells of paired rows in reading order. A row of three or more cells is kept as a picture. */
function readAcross(left: readonly Element[], right: readonly Element[], tops: readonly number[]): Leaf[] {
  const elements = [...left, ...right];
  const hasInnerCells = [left, right].some((side) => linesOf(side).filter(({ cells }) => cells > 1).length >= 3);
  if (hasInnerCells) {
    const box = unionAll(elements.map((element) => element.box));
    const pieces = elements.flatMap((element) => isRegion(element) ? element.region.pieces : element.segment.pieces);
    return [{ elements: [{ box, region: { kind: 'table', box, pieces } }] }];
  }
  const rowOf = ({ box }: Element) => Math.max(0, tops.filter((top) => top <= middleOf(box)).length - 1);
  const isRtl = isRightToLeft(elements.map((element) => isRegion(element) ? '' : segmentText(element.segment)).join(' '));
  return tops.flatMap((_, row) => (isRtl ? [right, left] : [left, right]).flatMap((side): Leaf[] => {
    const own = side.filter((element) => rowOf(element) === row);
    return own.length > 0 ? [{ elements: own, cell: true }] : [];
  }));
}

/** Column regions in reading order, or null when the page alternates too often to trust. */
export function orderElements(elements: Element[], depth = 0): Leaf[] | null {
  const gutter = depth < 6 ? findGutter(elements) : null;
  if (!gutter) return elements.length > 0 ? [{ elements }] : [];
  const { x, bands } = gutter;
  if (bands.filter(({ spanning, rows }) => !spanning && !rows).length > 5) return null;
  const leaves: Leaf[] = [];
  for (const { elements: band, spanning, rows } of bands) {
    const [left, right] = [band.filter(({ box }) => box[2] <= x + 1), band.filter(({ box }) => box[2] > x + 1)];
    if (rows) {
      leaves.push(...readAcross(left, right, rows.tops));
      continue;
    }
    for (const part of spanning ? [band] : [left, right]) {
      if (part.length === 0) continue;
      const inner = part.length < elements.length ? orderElements(part, depth + 1) : [{ elements: part }];
      if (!inner) return null;
      leaves.push(...inner);
    }
  }
  return leaves;
}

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
