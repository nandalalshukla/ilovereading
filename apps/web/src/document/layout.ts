import type { NormBox, TextRun } from './model.ts';
import {
  areaOf, centerInside, heightOf, median, middleOf, overlap, union, unionAll, widthOf,
} from './geometry.ts';
import type { Box } from './geometry.ts';
import { isRightToLeft } from './text.ts';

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
export type Region = { kind: RegionKind; box: Box; pieces: Piece[] };

export type Element = { box: Box; segment: Segment } | { box: Box; region: Region };
export type Leaf = Element[];

const wideGap = 1;

export function verticallyAligned(a: Box, b: Box) {
  return overlap(a[1], a[3], b[1], b[3]) >= Math.min(heightOf(a), heightOf(b)) * 0.5;
}

export function needsSpace(before: Piece, after: Piece, gap: number) {
  if (before.run.origin === 'ocr' || after.run.origin === 'ocr') return true;
  return gap > Math.min(before.size, after.size) * 0.13;
}

export function piecesText(pieces: readonly Piece[]) {
  let text = '';
  let previous: Piece | undefined;
  for (const piece of pieces) {
    if (piece.duplicate) continue;
    const separate = previous && !text.endsWith(' ') && !piece.text.startsWith(' ') &&
      needsSpace(previous, piece, Math.abs(piece.box[0] - previous.box[2]));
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
    }
    const pieces = group.flatMap((segment) => segment.pieces);
    const letters = pieces.reduce((total, { text }) => total + text.trim().length, 0);
    const bold = pieces.reduce((total, { text, run }) => total + (run.bold ? text.trim().length : 0), 0);
    return {
      segments: group,
      box: unionAll(group.map((segment) => segment.box)),
      size: sizeOf(pieces),
      text: group.map((segment) => piecesText(segment.pieces)).join(' '),
      bold: bold >= letters * 0.9,
    };
  });
}

export const isRegion = (element: Element): element is { box: Box; region: Region } => 'region' in element;
export const segmentText = (segment: Segment) => piecesText(segment.pieces);

type Gutter = { x: number; facing: number; bands: Element[][] };

/** How many text lines an element stands for when judging whether two columns face each other. */
function weightOf(element: Element, lineHeight: number) {
  return isRegion(element) ? Math.min(10, Math.max(1, Math.round(heightOf(element.box) / lineHeight))) : 1;
}

function splitAt(elements: readonly Element[], x: number, lineHeight: number): Gutter | null {
  const crosses = ({ box }: Element) => box[0] < x - 1 && box[2] > x + 1;
  const isLeft = ({ box }: Element) => box[2] <= x + 1;
  const sorted = [...elements].sort((a, b) => a.box[1] - b.box[1]);

  // Alternating runs of spanning content and side-by-side content, top to bottom.
  const bands: Element[][] = [[]];
  let spanning: Element | undefined;
  for (const element of sorted) {
    if (crosses(element)) {
      if (!spanning) bands.push([]);
      bands.at(-1)!.push(element);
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
      bands.at(-1)!.push(element);
      spanning = element;
      continue;
    }
    if (spanning) bands.push([]);
    spanning = undefined;
    bands.at(-1)!.push(element);
  }

  let facing = 0;
  let leftEdge = -Infinity;
  let rightEdge = Infinity;
  const texts: [string[], string[]] = [[], []];
  for (const band of bands) {
    if (band.some(crosses)) continue;
    const sides: [Element[], Element[]] = [band.filter(isLeft), band.filter((element) => !isLeft(element))];
    if (sides.some((side) => side.length === 0)) continue;
    const [left, right] = sides.map((side) => unionAll(side.map(({ box }) => box))) as [Box, Box];
    if (overlap(left[1], left[3], right[1], right[3]) <= 0) continue;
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
  if (facing < 3 || rightEdge - leftEdge < lineHeight * 0.45 || !texts.every(isColumn)) return null;
  return { x, facing, bands: bands.filter((band) => band.length > 0) };
}

function findGutter(elements: readonly Element[]): Gutter | null {
  const segments = elements.flatMap((element) => isRegion(element) ? [] : [element.segment]);
  if (segments.length < 4) return null;
  const lineHeight = median(segments.map((segment) => segment.size)) * 1.2;
  const starts = new Map<number, number>();
  for (const { box } of segments) {
    const key = Math.round(box[0] / 2);
    starts.set(key, Math.min(box[0], starts.get(key) ?? Infinity));
  }
  const counts = new Map<number, number>();
  for (const { box } of segments) counts.set(Math.round(box[0] / 2), (counts.get(Math.round(box[0] / 2)) ?? 0) + 1);
  const candidates = [...starts].sort(([a], [b]) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a - b).slice(0, 24);
  let best: Gutter | null = null;
  for (const [, start] of candidates) {
    const gutter = splitAt(elements, start - 1.5, lineHeight);
    if (gutter && (!best || gutter.facing > best.facing)) best = gutter;
  }
  return best;
}

/** Column regions in reading order, or null when the page alternates too often to trust. */
export function orderElements(elements: Element[], depth = 0): Leaf[] | null {
  const gutter = depth < 6 ? findGutter(elements) : null;
  if (!gutter) return elements.length > 0 ? [elements] : [];
  const { x, bands } = gutter;
  const isSpanning = (band: Element[]) => band.some(({ box }) => box[0] < x - 1 && box[2] > x + 1);
  if (bands.filter((band) => !isSpanning(band)).length > 5) return null;
  const leaves: Leaf[] = [];
  for (const band of bands) {
    const parts = isSpanning(band)
      ? [band]
      : [band.filter(({ box }) => box[2] <= x + 1), band.filter(({ box }) => box[2] > x + 1)];
    for (const part of parts) {
      if (part.length === 0) continue;
      const inner = part.length < elements.length ? orderElements(part, depth + 1) : [part];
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
  return Math.min(widthOf(box), heightOf(box)) <= 4 && Math.max(widthOf(box), heightOf(box)) >= 8 * Math.min(widthOf(box), heightOf(box));
}

export function joinRegions(a: Region, b: Region): Region {
  const larger = areaOf(a.box) >= areaOf(b.box) ? a : b;
  return { kind: larger.kind, box: union(a.box, b.box), pieces: [...a.pieces, ...b.pieces] };
}
