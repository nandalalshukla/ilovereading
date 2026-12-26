import type { GraphicRegion, NormBox, PageCoverage } from './model.ts';
import {
  areaOf, centerInside, heightOf, median, middleOf, overlap, overlapArea, union, unionAll, widthOf,
} from './geometry.ts';
import type { Box, Frame } from './geometry.ts';
import { assembleFigures, hasCaption } from './figures.ts';
import {
  goesOnAsText, isOptions, isProse, isTabular, isThinRule, joinRegions, piecesText, segmentText, takeInside, toRows, toSegments,
} from './layout.ts';
import type { Piece, Region, Row, Segment } from './layout.ts';
import { endsSentence, isMonospaced, isWordLike, listMarker } from './text.ts';

export type OmittedReason = NonNullable<PageCoverage['omittedGraphics']>[number]['reason'];
export type Omitted = { box: Box; reason: OmittedReason };

export type FoundRegions = {
  regions: Region[];
  /** Pictures with prose printed on them. The prose is read as text, so they hold no pieces. */
  backdrops: Region[];
  pieces: Piece[];
  /** Bullets drawn in front of a line. */
  marks: Box[];
  omitted: Omitted[];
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

/** A picture of text whose words are already known, from OCR or from an invisible text layer. */
function isScannedText(image: Box, hiddenText: boolean, inkIsKnown: boolean, pieces: readonly Piece[], pageArea: number) {
  if (pieces.length === 0) return false;
  const recognized = pieces.filter(({ run }) => run.origin === 'ocr').length;
  if (!hiddenText && recognized < pieces.length / 2) return false;
  const confidence = averageConfidence(pieces);
  if (confidence !== null && confidence < 50) return false;
  const rows = rowsOf(pieces);
  const words = rows.reduce((total, row) => total + row.text.split(' ').length, 0);
  if (areaOf(image) >= pageArea * 0.5) return words >= 3;
  // Whatever else such a picture shows was found in its pixels, or the words have to fill it.
  return words / rows.length >= 3 && (inkIsKnown || areaOf(unionAll(pieces.map(({ box }) => box))) >= areaOf(image) * 0.25);
}

/** Without a look at the pixels, any tall textless band of a scan may hold a picture. */
function findScanGaps(image: Box, pieces: readonly Piece[], frame: Frame): Region[] {
  const gaps: Region[] = [];
  let bottom = image[1];
  const check = (top: number) => {
    if (top - bottom > frame.height * 0.18) {
      gaps.push({ kind: 'unknown', box: [image[0], bottom + 2, image[2], top - 2], pieces: [] });
    }
  };
  for (const { box } of rowsOf(pieces)) {
    check(box[1]);
    bottom = Math.max(bottom, box[3]);
  }
  check(image[3]);
  return gaps;
}

const isEdgeStrip = (box: Box, frame: Frame) => heightOf(box) > frame.height * 0.7 && widthOf(box) < frame.width * 0.08 &&
  (box[0] < frame.width * 0.1 || box[2] > frame.width * 0.9);

function sameExtent(a: Box, b: Box) {
  return Math.abs(a[0] - b[0]) <= 3 && Math.abs(a[2] - b[2]) <= 3;
}

/**
 * Algorithms between three rules, with the title below the first one. Their steps, line numbers and
 * remarks only make sense in the places they are printed at, often next to another algorithm.
 */
function findAlgorithms(rules: readonly Box[], pieces: readonly Piece[]): Region[] {
  const wide = rules.filter((box) => widthOf(box) > 40 && widthOf(box) > heightOf(box)).sort((a, b) => a[1] - b[1]);
  return wide.flatMap((first) => {
    const [title, last] = wide.filter((box) => box[1] > first[3] && sameExtent(first, box));
    if (!title || !last) return [];
    const heading = rowsOf(takeInside(pieces, union(first, title)).inside);
    if (heading.length === 0 || heading.length > 3 || !/^(?:Algorithm|Procedure) \d+\b/i.test(heading[0]!.text)) return [];
    const box = union(first, last);
    const { inside } = takeInside(pieces, box, 1);
    return [{ kind: 'figure', box: union(box, unionAll(inside.map((piece) => piece.box))), pieces: inside, isText: 'code' }];
  });
}

/** Tables drawn with horizontal rules only. */
function findRuledTables(rules: readonly Box[], pieces: readonly Piece[]): Region[] {
  const tables: Region[] = [];
  let left = [...pieces];
  const remaining = rules.filter((box) => widthOf(box) > 40 && widthOf(box) > heightOf(box)).sort((a, b) => a[1] - b[1]);
  while (remaining.length > 0) {
    const first = remaining.shift()!;
    const chain = [first, ...remaining.filter((box) => sameExtent(first, box))];
    for (let length = chain.length; length >= 2; length -= 1) {
      const used = chain.slice(0, length);
      const box = unionAll(used);
      // Rules of one table can differ in width by a little, and its rows must not be counted for each of them.
      const { inside, outside } = takeInside(left, box, 1);
      const rows = rowsOf(inside);
      if (rows.length < 2 || !isTabular(rows) || rows.some((row) => row.segments.length === 1 && row.text.length > 80) || goesOnAsText(rows)) continue;
      tables.push({ kind: 'table', box: union(box, unionAll(inside.map((piece) => piece.box))), pieces: inside });
      left = outside;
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
      if (a.loss !== b.loss || overlapArea(a.box, b.box) <= Math.min(areaOf(a.box), areaOf(b.box)) * 0.3) continue;
      merged[left] = joinRegions(a, b);
      merged.splice(right, 1);
      right = left;
    }
  }
  return merged;
}

const isRecognizedRow = ({ segments }: Pick<Row, 'segments'>) => segments[0]!.pieces[0]!.run.origin === 'ocr';

/**
 * Rows of dots that lead to a page number. Recognition makes letters of them, so the page is
 * better seen. A few such rows on a page full of text are only dust.
 */
export function hasUnreadLeaders(segments: readonly Segment[]) {
  const rows = toRows(segments);
  const led = rows.filter((row) => {
    if (!isRecognizedRow(row)) return false;
    const tokens = row.text.split(' ');
    let longest = 0;
    for (let at = 0, length = 0; at < tokens.length; at += 1) {
      length = isWordLike(tokens[at]!) ? 0 : length + 1;
      longest = Math.max(longest, length);
    }
    return longest >= 4 && tokens.some((token) => /\p{L}{3}/u.test(token));
  });
  return led.length >= Math.max(3, rows.length * 0.08);
}

/** Ornaments, dust and shading that recognition took for scattered letters. */
export function findNoise(segments: readonly Segment[], bodySize: number): { regions: Region[]; segments: Segment[] } {
  const boxes = segments.filter((segment) => {
    const tokens = segmentText(segment).split(' ');
    return isRecognizedRow({ segments: [segment] }) && tokens.filter(isWordLike).length < tokens.length * 0.5;
  }).map(({ box }) => box);
  const areas: Box[] = [];
  for (const own of boxes) {
    let area = own;
    for (let index = 0; index < areas.length; index += 1) {
      const other = areas[index]!;
      if (overlap(area[0], area[2], other[0], other[2]) < -bodySize * 3 || overlap(area[1], area[3], other[1], other[3]) < -bodySize * 1.5) continue;
      area = union(area, other);
      areas.splice(index, 1);
      index = -1;
    }
    areas.push(area);
  }
  const regions: Region[] = [];
  let rest = [...segments];
  for (const box of areas) {
    const { inside, outside } = takeInside(rest, box, 1);
    const tokens = inside.flatMap((segment) => segmentText(segment).split(' '));
    if (tokens.length < 6 || tokens.filter(isWordLike).length > tokens.length * 0.4) continue;
    regions.push({ kind: 'figure', box: unionAll(inside.map((segment) => segment.box)), pieces: inside.flatMap(({ pieces }) => pieces) });
    rest = outside;
  }
  return { regions, segments: rest };
}

function isDecoration(rows: readonly Row[], box: Box) {
  if (isProse(rows) || goesOnAsText(rows)) return true;
  // One tinted line: a heading band, highlighted phrase or inline code.
  return rows.length === 1 && rows[0]!.segments.length === 1 && heightOf(box) <= rows[0]!.size * 2.5;
}

/** A bar with something above and below it, on the level of the text beside it. */
function findFractions(rules: readonly Box[], pieces: readonly Piece[], bodySize: number): { region: Region; rule: Box }[] {
  const found: { region: Region; rule: Box }[] = [];
  const taken = new Set<Piece>();
  for (const rule of rules) {
    if (widthOf(rule) > bodySize * 40 || widthOf(rule) < heightOf(rule) || rule[3] - rule[1] > 2) continue;
    const level = middleOf(rule);
    const near = pieces.filter((piece) => !taken.has(piece) && Math.abs(middleOf(piece.box) - level) < piece.size * 2.5);
    const within = near.filter(({ box, size }) => box[0] > rule[0] - size * 0.5 && box[2] < rule[2] + size * 0.5);
    /** With the raised and lowered figures of its line, which stand further from the bar. */
    const withScripts = (side: readonly Piece[], direction: -1 | 1) => side.length === 0 ? [] : within.filter((piece) => side.includes(piece) ||
      ((middleOf(piece.box) - level) * direction > 0 && side.some(({ box, size }) => piece.size < size * 0.85 &&
        overlap(piece.box[1], piece.box[3], box[1], box[3]) > heightOf(piece.box) * 0.3)));
    const above = withScripts(within.filter(({ box, size }) => middleOf(box) < level - size * 0.2 && level - box[3] < size * 0.35), -1);
    const below = withScripts(within.filter(({ box, size }) => middleOf(box) > level + size * 0.2 && box[1] - level < size * 0.35), 1);
    const parts = [...above, ...below];
    const beside = near.filter((piece) => !parts.includes(piece) && Math.abs(middleOf(piece.box) - level) < piece.size * 0.28 &&
      Math.max(piece.box[0] - rule[2], rule[0] - piece.box[2]) < piece.size * 2);
    // A long rule parts the cells of a table or two notes, unless a sign stands before it and formulas on both sides.
    if (widthOf(rule) > bodySize * 12 && !(beside.some(({ text }) => /^[=≈≡∝<>≤≥+−]$/.test(text.trim())) &&
      [above, below].every((side) => side.length > 0 && isWordlessFormula(piecesText(side))))) continue;
    const digits = (side: readonly Piece[]) => /^\d{1,4}$/.test(piecesText(side));
    let members: Piece[] = [];
    // The bar of a root covers what stands under it, whatever the line above ends with.
    // Its own sign touches the bar, unlike that of a root on the next line.
    // Below that bar, another one parts a fraction within the root.
    const root = near.filter(({ text, box, size }) => text.trim() === '√' && Math.abs(box[2] - rule[0]) < size * 0.4 &&
      !rules.some((other) => other[3] < rule[1] && rule[1] - other[3] < size * 1.6 && Math.abs(box[2] - other[0]) < size * 0.1 && other[2] >= rule[2] - 1))
      .sort((a, b) => Math.abs(a.box[2] - rule[0]) - Math.abs(b.box[2] - rule[0]))[0];
    if (root) members = below.length > 0 ? [root, ...below] : [];
    else if (above.length > 0 && below.length > 0 && (beside.length > 0 || (digits(above) && digits(below)))) members = parts;
    if (members.length === 0) continue;
    for (const piece of members) taken.add(piece);
    const label = !root && above.length > 0 && below.length > 0 ? `${piecesText(above)}/${piecesText(below)}` : piecesText(members);
    found.push({ rule, region: { kind: 'equation', box: union(rule, unionAll(members.map(({ box }) => box))), pieces: members, inline: 'fraction', label } });
  }
  return found;
}

/** Above this many, drawing each picture on its own would slow the reader down. */
const maxInlineMarks = 60;
/** A bullet is smaller than any box to tick, in units of the text size. */
const largestDot = 0.55;

/**
 * Marks that look the same down one edge are bullets. Marks that differ there show a state,
 * such as a ticked box, and marks between words are part of the sentence. Both stay visible.
 */
function sortMarks(found: readonly { box: Box; mark: number }[], pieces: readonly Piece[], bodySize: number) {
  const starts: { box: Box; mark: number }[] = [];
  const between: Box[] = [];
  for (const { box, mark } of found) {
    const opensLine = !pieces.some((piece) => overlap(piece.box[1], piece.box[3], box[1], box[3]) > heightOf(box) * 0.4 &&
      piece.box[2] <= box[0] + piece.size * 0.3 && box[0] - piece.box[2] < piece.size * 3);
    if (opensLine) starts.push({ box, mark });
    else between.push(box);
  }
  const marks: Box[] = [];
  const states: Box[] = [];
  for (const { box, mark } of starts) {
    // Boxes with and without a tick are equally large. A bullet below them is not.
    const sameEdge = starts.filter((other) => Math.abs(other.box[0] - box[0]) < bodySize * 0.3 &&
      Math.abs(heightOf(other.box) - heightOf(box)) < bodySize * 0.25);
    const isLevel = (other: Box) => overlap(other[1], other[3], box[1], box[3]) > heightOf(box) * 0.4;
    // "Yes" and "No" on one line each have a box, which looks the same until it is ticked.
    const isAnswer = heightOf(box) >= bodySize * largestDot && (
      starts.some((other) => other.box !== box && isLevel(other.box)) || pieces.some((piece) => piece.box[2] <= box[0] && isLevel(piece.box)));
    const repeated = heightOf(box) < bodySize * largestDot || starts.filter((other) => other.mark === mark).length > 1;
    (repeated && !isAnswer && sameEdge.every((other) => other.mark === mark) ? marks : states).push(box);
  }
  return { marks, states, between };
}

export function findRegions(
  graphics: readonly GraphicRegion[],
  unreadInk: readonly NormBox[] | undefined,
  allPieces: readonly Piece[],
  frame: Frame,
  bodySize: number,
): FoundRegions {
  const pageArea = frame.width * frame.height;
  let pieces = [...allPieces];
  const regions: Region[] = [];
  const backdrops: Region[] = [];
  const omitted: Omitted[] = [];
  const omit = (box: Box, reason: OmittedReason) => { omitted.push({ box, reason }); };
  const boxes = graphics.map((graphic) => ({ ...graphic, box: frame.toFrame(graphic.bbox) }));
  const rules = boxes.filter(({ kind, box, mark }) => kind === 'vector' && mark === undefined && isThinRule(box)).map(({ box }) => box);
  const claim = (region: Region) => {
    const claimed = new Set(region.pieces);
    pieces = pieces.filter((piece) => !claimed.has(piece));
    regions.push(region);
  };

  const fractions = findFractions(rules, pieces, bodySize);
  const inFraction = new Set(fractions.map(({ rule }) => rule));

  /** Leaves out a frame or tint, and keeps what is drawn on it apart from the text. */
  const omitFrame = (box: Box, parts: readonly NormBox[] = []) => {
    omit(box, 'decoration');
    for (const part of parts.map((own) => frame.toFrame(own))) {
      const { inside } = takeInside(pieces, part);
      const rows = rowsOf(inside);
      if (isProse(rows) || goesOnAsText(rows)) backdrops.push({ kind: 'figure', box: part, pieces: [] });
      else if (!isDecoration(rows, part)) claim({ kind: 'figure', box: part, pieces: inside });
    }
  };

  for (const { kind, box, mark, hiddenText, missing, parts } of boxes.sort((a, b) => areaOf(b.box) - areaOf(a.box))) {
    if (mark !== undefined || (kind === 'vector' && isThinRule(box))) continue;
    const { inside } = takeInside(pieces, box);
    if (missing) {
      const region: Region = { kind: 'figure', box, pieces: [], loss: 'picture' };
      if (inside.length > 0) backdrops.push(region);
      else claim(region);
      continue;
    }
    // Nobody misses the shadow of a binding or a coloured edge.
    if (isEdgeStrip(box, frame) && inside.length === 0) {
      omit(box, 'decoration');
      continue;
    }
    const isFigure = kind === 'image' && areaOf(box) < pageArea * 0.5 && hasCaption(box, pieces.filter((piece) => !inside.includes(piece)), bodySize);
    if (kind === 'image' && !isFigure && isScannedText(box, hiddenText === true, unreadInk !== undefined, inside, pageArea)) {
      omit(box, 'text-background');
      if (!unreadInk && areaOf(box) >= pageArea * 0.5) regions.push(...findScanGaps(box, inside, frame));
      continue;
    }
    if (kind === 'vector' && areaOf(box) >= pageArea * 0.95) {
      omitFrame(box, parts);
      continue;
    }
    const rows = rowsOf(inside);
    if (kind === 'image' && !isFigure && inside.length > 0) {
      if (isProse(rows) || goesOnAsText(rows)) {
        backdrops.push({ kind: 'figure', box, pieces: [] });
        continue;
      }
      if (areaOf(box) >= pageArea * 0.5) {
        return { regions: [], backdrops: [], pieces: [], marks: [], omitted: [], wholePage: true };
      }
    }
    if (kind === 'vector' && inside.length > 0 && isDecoration(rows, box)) {
      omitFrame(box, parts);
      continue;
    }
    claim({ kind: kind === 'vector' && isTabular(rows) ? 'table' : 'figure', box, pieces: inside });
  }
  const scans = omitted.filter(({ reason }) => reason === 'text-background');
  for (const ink of unreadInk ?? []) {
    const box = frame.toFrame(ink);
    // A picture that is shown anyway needs no second one of its parts.
    if (!scans.some((scan) => centerInside(box, scan.box))) continue;
    const { inside } = takeInside(pieces, box);
    if (isEdgeStrip(box, frame) && inside.length === 0) omit(box, 'decoration');
    // A shaded panel or a frame around text that was read holds nothing more.
    else if (isProse(rowsOf(inside))) {
      // Lines that fill the box mean a frame. Beside a few lines, most of it is a drawing.
      const covered = rowsOf(inside).reduce((total, row) => total + widthOf(row.box) * row.size * 1.4, 0);
      if (covered > areaOf(box) * 0.4 || areaOf(box) > pageArea * 0.7) omit(box, 'decoration');
      else backdrops.push({ kind: 'figure', box, pieces: [] });
    }
    // A ticked box is often read as a letter or two, which would say nothing in its label.
    else if (heightOf(box) < bodySize * 1.8 && widthOf(box) < bodySize * 1.8) claim({ kind: 'figure', box, pieces: inside, inline: 'mark', label: '' });
    else claim({ kind: 'figure', box, pieces: inside });
  }
  for (const algorithm of findAlgorithms(rules, pieces)) claim(algorithm);
  for (const table of findRuledTables(rules.filter((rule) => !inFraction.has(rule)), pieces)) claim(table);

  const merged = mergeOverlapping(regions);
  const isInside = (box: Box) => merged.some((region) => centerInside(box, region.box, 1));
  const looseMarks = boxes.filter(({ box, mark }) => mark !== undefined && !isInside(box)).map(({ box }) => box);
  pieces = assembleFigures(merged, pieces, rules.filter((rule) => !inFraction.has(rule) && !isInside(rule)), looseMarks, bodySize);
  for (const { region, rule } of fractions) {
    if (isInside(rule)) continue;
    const members = new Set(region.pieces);
    pieces = pieces.filter((piece) => !members.has(piece));
    merged.push(region);
  }
  for (const rule of rules) if (!isInside(rule)) omit(rule, 'decoration');

  const loose = boxes.flatMap(({ box, mark }) => mark === undefined || isInside(box) ? [] : [{ box, mark }]);
  const { marks, states, between } = sortMarks(loose, pieces, bodySize);
  for (const box of marks) omit(box, 'bullet');
  const tooMany = between.length > maxInlineMarks;
  if (tooMany) for (const box of between) omit(box, 'unplaced');
  for (const box of [...states, ...tooMany ? [] : between]) {
    const isSquare = widthOf(box) < heightOf(box) * 1.25 && heightOf(box) < widthOf(box) * 1.25;
    merged.push({ kind: 'figure', box, pieces: [], inline: states.includes(box) || isSquare ? 'mark' : 'icon' });
  }
  for (const region of merged) {
    if (!region.inline && !region.loss && region.kind === 'figure' && region.pieces.length === 0 && heightOf(region.box) < bodySize * 1.8) region.inline = 'icon';
  }
  return { regions: merged, backdrops, pieces, marks, omitted, wholePage: false };
}

const mathSign = /[=<>≤≥≈≠≡±×÷∝→∂∑∏∫√∞∈∇⋅]/;
const relation = /[=<>≤≥≈≠≡∝→]/;
const mathFont = /^(?:CMMI|CMSY|CMEX|MSAM|MSBM|EUFM|Symbol|.*Math)/i;
const functionNames = /^(?:sinh?|cosh?|tanh?|log|exp|max|min|limsup|lim|mod|arcsin|arccos|arctan|const|where)$/i;

function hasWords(text: string) {
  return (text.match(/\p{L}{4,}/gu) ?? []).some((word) => !functionNames.test(word));
}

/** Nothing but symbols, single letters and names of functions. */
export const isWordless = (text: string) =>
  (text.match(/\p{L}{2,}/gu) ?? []).every((word) => functionNames.test(word));

/** The same where two letters next to each other may be a product. */
export const isWordlessFormula = (text: string) => isWordless(text.replace(/(?<!\p{L})\p{L}{2}(?!\p{L})/gu, ''));

/** Displayed formulas, judged from symbols, the absence of words, and white space around them. */
export function isEquation(row: Row, before: Row | undefined, after: Row | undefined, left: number, pitch: number) {
  const { text, box } = row;
  if (text.length > 160 || isMonospaced(row)) return false;
  // A number of its own at the end of the line leaves no doubt, whatever names the formula uses.
  const isNumbered = /\(\d{1,3}(?:\.\d+)?[a-z]?\)$/.test(text) && box[0] - left > row.size && text.split(' ').filter(hasWords).length <= 3;
  if (hasWords(text) && !isNumbered) return false;
  const letters = row.segments.flatMap((segment) => segment.pieces);
  const inMathFont = letters.filter(({ run }) => mathFont.test(run.fontName ?? '')).length > letters.length / 2;
  if (!inMathFont && !(relation.test(text) && /[\p{L}\d]\S*\s*[=<>≤≥≈≠≡∝→]\s*\S/u.test(text))) return false;
  const roomBefore = !before || middleOf(box) - middleOf(before.box) > pitch * 1.25;
  const roomAfter = !after || middleOf(after.box) - middleOf(box) > pitch * 1.25;
  return box[0] - left > row.size || (roomBefore && roomAfter);
}

const equationNumber = /^\(\d{1,3}(?:\.\d+)?[a-z]?\)$/;

/** A short line without words, or one whose only words are the names of quantities. */
export const isFormulaPart = (text: string) => text.length <= 48 && !endsSentence(text) &&
  (isWordless(text) || (/[=<>≤≥≈×÷∑∏√−+]/.test(text) && !/\p{Ll}{2,} \p{Ll}{3,}/u.test(text)));

/** Numerators, limits and equation numbers around a formula. */
export function belongsToEquation(row: Row, equation: Box, size: number) {
  if (equationNumber.test(row.text)) return middleOf(row.box) > equation[1] - size && middleOf(row.box) < equation[3] + size;
  if (row.text.length > 24 || (hasWords(row.text) && !relation.test(row.text))) return false;
  const gap = Math.max(row.box[1] - equation[3], equation[1] - row.box[3]);
  const horizontal = overlap(row.box[0], row.box[2], equation[0], equation[2]);
  return gap < size * 0.6 && horizontal > -size * 2 && (mathSign.test(row.text) || row.text.length <= 12);
}

const pageNumber = /^(?:\d{1,4}|[ivxlc]{1,7})$/i;

/** A contents page: every line ends in a page number, and the numbers never go back. */
function isContents(rows: readonly Row[]) {
  const last = rows.map((row) => segmentText(row.segments.at(-1)!).replace(/^[.\s·…]+/, ''));
  const values = last.map(Number);
  return last.every((text) => pageNumber.test(text)) &&
    values.every((value, index) => index === 0 || Number.isNaN(value) || !(value < values[index - 1]!));
}

/** Rows of single letters, as in a word search. Their order down and across is the content. */
export function findLetterGrid(rows: readonly Row[], start: number) {
  let end = start;
  while (end < rows.length) {
    const cells = rows[end]!.text.split(' ');
    if (cells.length < 5 || cells.filter((cell) => /^[\p{Script=Latin}\d]$/u.test(cell)).length < cells.length * 0.8) break;
    end += 1;
  }
  return end - start >= 3 ? end : null;
}

/** Consecutive rows whose short cells share column edges, without any drawn lines. */
export function findPlainTable(rows: readonly Row[], start: number, bodySize: number) {
  let end = start;
  let previous: Row | undefined;
  while (end < rows.length) {
    const row = rows[end]!;
    if (row.segments.length < 2 || isOptions(row)) break;
    if (previous) {
      const aligned = row.segments.filter(({ box }) => previous!.segments.some((other) =>
        Math.abs(other.box[0] - box[0]) < bodySize * 0.6 || Math.abs(other.box[2] - box[2]) < bodySize * 0.6 ||
        Math.abs(other.box[0] + other.box[2] - box[0] - box[2]) < bodySize)).length;
      if (aligned < row.segments.length * 0.7 || middleOf(row.box) - middleOf(previous.box) > bodySize * 4) break;
    }
    previous = row;
    end += 1;
  }
  const table = rows.slice(start, end);
  if (table.length < 3) return null;
  const cells = table.flatMap(({ segments }) => segments.map((segment) => segmentText(segment).length));
  if (table.some(({ segments }) => segments.length > 2)) return median(cells) <= 24 ? end : null;
  // Two columns are weaker evidence: numbered lists and contents pages look alike.
  const isList = table.filter(({ segments }) => listMarker.test(segmentText(segments[0]!))).length > table.length / 2;
  return !isList && !isContents(table) && Math.max(...cells) <= 48 ? end : null;
}
