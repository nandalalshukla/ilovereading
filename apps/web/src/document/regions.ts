import type { GraphicRegion } from './model.ts';
import {
  areaOf, heightOf, median, middleOf, overlap, overlapArea, union, unionAll, widthOf,
} from './geometry.ts';
import type { Box, Frame } from './geometry.ts';
import {
  isProse, isTabular, isThinRule, joinRegions, segmentText, takeInside, toRows, toSegments,
} from './layout.ts';
import type { Piece, Region, Row } from './layout.ts';

export const captionStart = /^(?:figure|fig\.|table|chart|plate|scheme|diagram|listing|exhibit)\s*(?:\d+|[ivx]+\b)/i;

const axisLabel = /^[\d.,%+\-–−×°$€£\s]+\p{L}{0,3}$/u;

export type FoundRegions = {
  regions: Region[];
  pieces: Piece[];
  /** Bullets and check boxes drawn in front of a line. */
  marks: Box[];
  /** The drawing cannot be told apart from the text on top of it. */
  wholePage: boolean;
};

function rowsOf(pieces: readonly Piece[]) {
  return toRows(toSegments(pieces));
}

function averageConfidence(pieces: readonly Piece[]) {
  const values = pieces.flatMap(({ run }) => run.origin === 'ocr' ? [run.confidence ?? 80] : []);
  return values.length > 0 ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

/** A photographed or scanned page whose recognized words are the content. */
function isScannedText(image: Box, pieces: readonly Piece[], pageArea: number) {
  if (pieces.length === 0) return false;
  const confidence = averageConfidence(pieces);
  if (confidence !== null && confidence < 50) return false;
  const rows = rowsOf(pieces);
  const words = rows.reduce((total, row) => total + row.text.split(' ').length, 0);
  if (areaOf(image) >= pageArea * 0.5) return confidence !== null ? words >= 3 : words >= 40;
  return words / rows.length >= 3 && areaOf(unionAll(pieces.map(({ box }) => box))) >= areaOf(image) * 0.25;
}

/** Tall textless bands inside a scanned page are usually pictures that OCR cannot report. */
function findScanGaps(image: Box, pieces: readonly Piece[], frame: Frame): Region[] {
  const rows = rowsOf(pieces);
  const gaps: Region[] = [];
  let bottom = rows[0]?.box[3] ?? 0;
  for (const { box } of rows.slice(1)) {
    if (box[1] - bottom > frame.height * 0.18) {
      gaps.push({ kind: 'unknown', box: [image[0], bottom + 2, image[2], box[1] - 2], pieces: [] });
    }
    bottom = Math.max(bottom, box[3]);
  }
  return gaps;
}

function sameExtent(a: Box, b: Box) {
  return Math.abs(a[0] - b[0]) <= 3 && Math.abs(a[2] - b[2]) <= 3;
}

/** Tables drawn with horizontal rules only. */
function findRuledTables(rules: readonly Box[], pieces: readonly Piece[]): Region[] {
  const tables: Region[] = [];
  const remaining = rules.filter((box) => widthOf(box) > 40 && widthOf(box) > heightOf(box)).sort((a, b) => a[1] - b[1]);
  while (remaining.length > 0) {
    const first = remaining.shift()!;
    const chain = [first, ...remaining.filter((box) => sameExtent(first, box))];
    for (let length = chain.length; length >= 2; length -= 1) {
      const used = chain.slice(0, length);
      const box = unionAll(used);
      const { inside } = takeInside(pieces, box, 1);
      const rows = rowsOf(inside);
      if (rows.length < 2 || !isTabular(rows) || rows.some((row) => row.segments.length === 1 && row.text.length > 80)) continue;
      tables.push({ kind: 'table', box: union(box, unionAll(inside.map((piece) => piece.box))), pieces: inside });
      for (const rule of used.slice(1)) remaining.splice(remaining.indexOf(rule), 1);
      break;
    }
  }
  return tables;
}

function mergeOverlapping(regions: Region[]) {
  const merged = [...regions];
  for (let left = 0; left < merged.length; left += 1) {
    for (let right = left + 1; right < merged.length; right += 1) {
      const a = merged[left]!;
      const b = merged[right]!;
      if (overlapArea(a.box, b.box) <= Math.min(areaOf(a.box), areaOf(b.box)) * 0.3) continue;
      merged[left] = joinRegions(a, b);
      merged.splice(right, 1);
      right = left;
    }
  }
  return merged;
}

/** Axis numbers sit just outside the drawing they belong to. */
function absorbLabels(region: Region, pieces: readonly Piece[], bodySize: number) {
  if (region.kind !== 'figure') return pieces;
  const reach = bodySize * 1.5;
  const near: Piece[] = [];
  const box: Box = [region.box[0] - reach, region.box[1] - reach, region.box[2] + reach, region.box[3] + reach];
  const { inside } = takeInside(toSegments(pieces), box, 0);
  for (const segment of inside) {
    const text = segmentText(segment);
    if (captionStart.test(text) || text.length > 24) continue;
    if (axisLabel.test(text) || segment.size <= bodySize * 0.85) near.push(...segment.pieces);
  }
  if (near.length === 0) return pieces;
  region.pieces.push(...near);
  region.box = union(region.box, unionAll(near.map((piece) => piece.box)));
  const taken = new Set(near);
  return pieces.filter((piece) => !taken.has(piece));
}

function isDecoration(rows: readonly Row[], box: Box) {
  if (isProse(rows)) return true;
  // One tinted line: a heading band, highlighted phrase or inline code.
  return rows.length === 1 && rows[0]!.segments.length === 1 && heightOf(box) <= rows[0]!.size * 2.5;
}

export function findRegions(
  graphics: readonly GraphicRegion[],
  allPieces: readonly Piece[],
  frame: Frame,
  bodySize: number,
): FoundRegions {
  const pageArea = frame.width * frame.height;
  let pieces = [...allPieces];
  const regions: Region[] = [];
  const marks: Box[] = [];
  const boxes = graphics.map(({ kind, bbox }) => ({ kind, box: frame.toFrame(bbox) }));
  const rules = boxes.filter(({ kind, box }) => kind === 'vector' && isThinRule(box)).map(({ box }) => box);
  const claim = (region: Region) => {
    const claimed = new Set(region.pieces);
    pieces = pieces.filter((piece) => !claimed.has(piece));
    regions.push(region);
  };

  for (const { kind, box } of boxes.sort((a, b) => areaOf(b.box) - areaOf(a.box))) {
    if (kind === 'vector' && isThinRule(box)) continue;
    const { inside } = takeInside(pieces, box);
    if (kind === 'image' && isScannedText(box, inside, pageArea)) {
      if (areaOf(box) >= pageArea * 0.5) regions.push(...findScanGaps(box, inside, frame));
      continue;
    }
    if (kind === 'image' && areaOf(box) >= pageArea * 0.5 && inside.length > 0) {
      return { regions: [], pieces: [], marks: [], wholePage: true };
    }
    const rows = rowsOf(inside);
    if (kind === 'vector' && inside.length > 0 && isDecoration(rows, box)) continue;
    const isMark = Math.max(widthOf(box), heightOf(box)) < bodySize * 1.2 && inside.length === 0;
    if (isMark && pieces.some((piece) => overlap(piece.box[1], piece.box[3], box[1], box[3]) > 0 &&
      piece.box[0] - box[2] >= -1 && piece.box[0] - box[2] < bodySize * 2.5)) {
      marks.push(box);
      continue;
    }
    claim({
      kind: kind === 'vector' && isTabular(rows) ? 'table' : isMark ? 'unknown' : 'figure',
      box,
      pieces: inside,
    });
  }
  for (const table of findRuledTables(rules, pieces)) claim(table);
  const merged = mergeOverlapping(regions);
  for (const region of merged) pieces = [...absorbLabels(region, pieces, bodySize)];
  return { regions: merged, pieces, marks, wholePage: false };
}

const mathSign = /[=<>≤≥≈≠≡±×÷∝→∂∑∏∫√∞∈∇⋅]/;
const relation = /[=<>≤≥≈≠≡∝→]/;
const mathFont = /^(?:CMMI|CMSY|CMEX|MSAM|MSBM|EUFM|Symbol|.*Math)/i;
const functionNames = /^(?:sinh?|cosh?|tanh?|log|exp|max|min|limsup|lim|mod|arcsin|arccos|arctan|const|where)$/i;

function hasWords(text: string) {
  return (text.match(/\p{L}{4,}/gu) ?? []).some((word) => !functionNames.test(word));
}

/** Displayed formulas, judged from symbols, the absence of words, and white space around them. */
export function isEquation(row: Row, before: Row | undefined, after: Row | undefined, left: number, pitch: number) {
  const { text, box } = row;
  if (text.length > 160 || hasWords(text)) return false;
  const letters = row.segments.flatMap((segment) => segment.pieces);
  const inMathFont = letters.filter(({ run }) => mathFont.test(run.fontName ?? '')).length > letters.length / 2;
  if (!inMathFont && !(relation.test(text) && /[\p{L}\d]\S*\s*[=<>≤≥≈≠≡∝→]\s*\S/u.test(text))) return false;
  const roomBefore = !before || middleOf(box) - middleOf(before.box) > pitch * 1.25;
  const roomAfter = !after || middleOf(after.box) - middleOf(box) > pitch * 1.25;
  return box[0] - left > row.size || (roomBefore && roomAfter);
}

/** Numerators, limits and equation numbers around a formula. */
export function belongsToEquation(row: Row, equation: Box, size: number) {
  if (row.text.length > 24 || hasWords(row.text)) return false;
  const gap = Math.max(row.box[1] - equation[3], equation[1] - row.box[3]);
  const horizontal = overlap(row.box[0], row.box[2], equation[0], equation[2]);
  return gap < size * 0.6 && horizontal > -size * 2 && (mathSign.test(row.text) || row.text.length <= 12);
}

/** Consecutive rows whose short cells share column edges, without any drawn lines. */
export function findPlainTable(rows: readonly Row[], start: number, bodySize: number) {
  let end = start;
  let previous: Row | undefined;
  while (end < rows.length) {
    const row = rows[end]!;
    if (row.segments.length < 3) break;
    if (previous) {
      const aligned = row.segments.filter(({ box }) => previous!.segments.some((other) =>
        Math.abs(other.box[0] - box[0]) < bodySize * 0.6 || Math.abs(other.box[2] - box[2]) < bodySize * 0.6 ||
        Math.abs(other.box[0] + other.box[2] - box[0] - box[2]) < bodySize)).length;
      if (aligned < row.segments.length * 0.7 || middleOf(row.box) - middleOf(previous.box) > bodySize * 4) break;
    }
    previous = row;
    end += 1;
  }
  const cells = rows.slice(start, end).flatMap(({ segments }) => segments.map((segment) => segmentText(segment).length));
  return end - start >= 3 && median(cells) <= 24 ? end : null;
}
