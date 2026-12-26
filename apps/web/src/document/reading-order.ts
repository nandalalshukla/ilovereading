import { areaOf, centerInside, heightOf, median, middleOf, overlap, overlapArea, unionAll } from './geometry.ts';
import type { Box } from './geometry.ts';
import { isKey, isSpaced, readFacing, usualPitches } from './facing.ts';
import type { Facing, Line } from './facing.ts';
import { elementPieces, isRegion, segmentText, startsWithMark, toRows, verticallyAligned } from './layout.ts';
import type { Element, Leaf, Row } from './layout.ts';
import { enumerator, isRightToLeft, listMarker } from './text.ts';

type Sides = [left: Element[], right: Element[]];
/** A stretch of the page from top to bottom. Without sides, nothing stands beside anything else. */
type Band = { elements: Element[]; sides: Sides | null; facing?: Facing };
/** The right margins of both sides, which one short row does not show. */
type Edges = readonly [left: number, right: number];
type Gutter = {
  x: number; score: number; bands: Band[]; edges: Edges; tail: boolean;
  /** Both sides are plainly columns of running text, also where one of the bands does not show it. */
  trusted?: boolean;
};

/** Scattered text can be divided in very many ways, so each group is judged once and only so many are. */
type Search = {
  known: Map<string, Gutter | null>;
  /** Groups are put into lines again and again while their gutters are compared. */
  lines: Map<string, Line[]>;
  ids: Map<Element, number>;
  /** Boxes that are drawn around text. */
  frames: readonly Box[];
  left: number;
  /** Bands of the page whose order is not certain. */
  doubts: number;
};
const keyOf = (elements: readonly Element[], { ids }: Search) => elements.map((element) => ids.get(element)!).sort((a, b) => a - b).join();
const maxGroups = 200;

export type ReadingOrder = {
  leaves: Leaf[];
  /** Some part of the text could be read in another way, which nothing on the page rules out. */
  doubtful: boolean;
};

/** How many text lines an element stands for when judging whether two columns face each other. */
function weightOf(element: Element, lineHeight: number) {
  return isRegion(element) && !element.region.inline ? Math.min(10, Math.max(1, Math.round(heightOf(element.box) / lineHeight))) : 1;
}

function linesOf(elements: readonly Element[], search: Search): Line[] {
  const key = keyOf(elements, search);
  const known = search.lines.get(key);
  if (known) return known;
  const rows = toRows(elements.flatMap((element) => isRegion(element) ? [] : [element.segment]));
  const lines = rows.map(({ box, size, text, bold, segments }) => ({
    box, size, text, bold, drawn: segments.flatMap(({ pieces }) => pieces.flatMap(({ drawn }) => drawn === undefined ? [] : [drawn])),
  }));
  search.lines.set(key, lines);
  return lines;
}

/** The part of a side that stands next to the gutter, when the side has columns of its own. */
function nearest(side: readonly Element[], key: 'left' | 'right', search: Search): Element[] {
  const inner = findGutter(side, search);
  if (!inner) return [...side];
  const part = side.filter(({ box }) => key === 'left' ? box[0] >= inner.x - 1 : box[2] <= inner.x + 1);
  return part.length > 0 ? nearest(part, key, search) : [...side];
}

const hasLetters = (text: string) => /\p{L}{2}/u.test(text);
/** A bullet, a list number or a price beside its text is part of the same line. */
const isBare = (text: string) => listMarker.test(text) || (!hasLetters(text) && text.length < 4);

/** A term whose text begins below the rest of the text before it. */
const isLateLabel = (label: Line, lines: readonly Line[]) => label.text.length <= 28 && middleOf(label.box) > lines[0]!.box[3];

function readSides([left, right]: Sides, edges: Edges, search: Search): Facing | null {
  const [near, far] = [linesOf(nearest(left, 'left', search), search), linesOf(nearest(right, 'right', search), search)];
  if (near.length < 1 || far.length < 2 || (near.length < 2 && !isLateLabel(near[0]!, far))) return null;
  const count = (lines: readonly Line[], test: (text: string) => boolean) => lines.filter(({ text }) => test(text)).length / lines.length;
  if (count(far, isBare) > 0.25 || count(far, hasLetters) < 0.5) return null;
  const edge = (lines: readonly Line[]) => Math.max(...lines.map(({ box }) => box[2]));
  const isWhole = edge(far) >= Math.max(...right.map(({ box }) => box[2])) - 1;
  const facing = readFacing(near, far, [edges[0], isWhole ? edges[1] : edge(far)]);
  if (count(near, isBare) > 0.25) {
    if (facing.read === 'rows') return facing;
    const isRow = near.every(({ box }) => far.some((line) => verticallyAligned(line.box, box)));
    return isRow ? { read: 'rows', tops: near.map(({ box }) => box[1]) } : null;
  }
  // A title and a line above a picture on each side are the heads of two columns.
  const isHead = near.length < 3 && far.length < 3 && [left, right].every((side) => side.some((element) => isRegion(element) && !element.region.inline));
  if (isHead && facing.read !== 'rows') return { read: 'columns', proven: false };
  if (facing.read !== 'doubt') return facing;
  // Three columns whose entries happen to line up in two of them.
  const inner = findGutter(right, search)?.bands.find(({ sides }) => sides);
  return inner?.facing?.read === 'columns' ? inner.facing : facing;
}

type Cut = { top: number; bottom: number; title: boolean };

/**
 * Lines with nothing beside them, such as the title of the rows below or the question above
 * its answers. They are looked for only where both sides stop and go on together.
 */
function findTitles([left, right]: Sides, search: Search): Cut[] {
  const lines = linesOf(left, search);
  const others = linesOf(right, search);
  const [usual] = usualPitches(lines, others);
  const bodySize = median([...lines, ...others].map(({ size }) => size));
  const isTitle = (line: Line, index: number) => {
    const before = lines[index - 1];
    return (line.bold || line.size > bodySize * 1.12 || /^\(?\d{1,3}[.)]\s/.test(line.text) || line.text.endsWith('?')) &&
      (!before || isSpaced(line, before, usual));
  };
  const isAlone = ({ box }: Line) => !others.some((other) => overlap(other.box[1], other.box[3], box[1], box[3]) > heightOf(box) * 0.2);
  const cuts: Cut[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!isAlone(lines[index]!) || !isTitle(lines[index]!, index)) continue;
    let end = index;
    while (lines[end + 1] && isAlone(lines[end + 1]!) && (!isSpaced(lines[end + 1]!, lines[end]!, usual) || isTitle(lines[end + 1]!, end + 1))) end += 1;
    const next = lines[end + 1];
    const [top, bottom] = [lines[index]!.box[1], lines[end]!.box[3]];
    const below = others.find(({ box }) => middleOf(box) > bottom);
    if (next && isSpaced(next, lines[end]!, usual) && below && verticallyAligned(next.box, below.box) &&
      others.every(({ box }) => box[3] <= top + 1 || box[1] >= bottom - 1)) cuts.push({ top, bottom, title: true });
    index = end;
  }
  return cuts;
}

/** White space across both sides, wider than between paragraphs. What follows may be read differently. */
function findBreaks({ elements }: Band, lineHeight: number): Cut[] {
  const cuts: Cut[] = [];
  let bottom = Infinity;
  for (const { box } of [...elements].sort((a, b) => a.box[1] - b.box[1])) {
    if (box[1] - bottom > lineHeight * 1.2) cuts.push({ top: bottom, bottom: box[1], title: false });
    bottom = bottom === Infinity ? box[3] : Math.max(bottom, box[3]);
  }
  return cuts;
}

function cutBand({ sides }: Band, cuts: readonly Cut[]): Band[] {
  const bands: Band[] = [];
  const add = (from: number, to: number, alone: boolean) => {
    const within = (side: Element[]) => side.filter(({ box }) => middleOf(box) >= from && middleOf(box) < to);
    const [left, right] = sides!.map(within) as Sides;
    if (left.length + right.length === 0) return;
    bands.push({ elements: [...left, ...right], sides: alone || left.length === 0 || right.length === 0 ? null : [left, right] });
  };
  let from = -Infinity;
  for (const { top, bottom, title } of [...cuts].sort((a, b) => a.top - b.top)) {
    add(from, top, false);
    if (title) add(top, bottom, true);
    from = title ? bottom : top;
  }
  add(from, Infinity, false);
  return bands;
}

/** One label or cell beside another is read across when both begin on the same line. */
function readRow([left, right]: Sides, search: Search): Facing | null {
  const top = (side: Element[]) => side.reduce((a, b) => a.box[1] <= b.box[1] ? a : b).box;
  if (Math.min(linesOf(left, search).length, linesOf(right, search).length) !== 1) return null;
  return verticallyAligned(top(left), top(right)) ? { read: 'rows', tops: [Math.min(top(left)[1], top(right)[1])] } : { read: 'doubt' };
}

const isPlain = (facing: Facing) => facing.read === 'rows' || facing.read === 'either' || (facing.read === 'columns' && facing.proven);

/** Reads the parts of a band one by one, or null when that shows nothing new or leaves a doubt. */
function readParts(band: Band, cuts: readonly Cut[], edges: Edges, search: Search): { parts: Band[]; plain: boolean } | null {
  if (cuts.length === 0) return null;
  const parts = cutBand(band, cuts).map((part): Band => {
    const facing = part.sides && (readSides(part.sides, edges, search) ?? readRow(part.sides, search));
    // Tables are recognized row by row, in a band of their own.
    return !facing || facing.read === 'table' ? { elements: part.elements, sides: null } : { ...part, facing };
  });
  const tellsMore = parts.some(({ sides, facing, elements }) => {
    const lines = linesOf(elements, search).length;
    if (!facing) return lines >= 3 && elements.filter((element) => !isRegion(element)).length > lines;
    return facing.read === 'rows' ? facing.tops.length > 1 || sides!.some((side) => linesOf(side, search).some(isKey)) : facing.read === 'columns' && facing.proven;
  });
  if (!tellsMore) return null;
  // A title cuts both sides, which would be wrong for columns.
  const cutsText = cuts.some(({ title }) => title);
  // Two paragraphs that happen to begin beside two others are no rows inside columns of text.
  const isColumns = parts.some(({ facing }) => facing?.read === 'columns' && !facing.proven);
  const isWeak = (facing: Facing) => facing.read === 'rows' && facing.tops.length === 2;
  return { parts, plain: parts.every(({ facing }) => !facing || (isPlain(facing) ? !(isColumns && isWeak(facing)) : !cutsText && facing.read === 'columns')) };
}

function areFramedApart(sides: Sides, { frames }: Search) {
  const [left, right] = sides.map((side) => unionAll(side.map(({ box }) => box))) as [Box, Box];
  const holds = (frame: Box, box: Box) => centerInside(box, frame) && overlapArea(frame, box) > areaOf(box) * 0.95;
  return frames.some((frame) => holds(frame, left) && !holds(frame, right)) && frames.some((frame) => holds(frame, right) && !holds(frame, left));
}

/** Reads each band, and tries whether titles or white space inside a band make its rows plain. */
function settle(band: Band, edges: Edges, lineHeight: number, search: Search): Band[] {
  if (!band.sides) return [band];
  // A frame around each side parts them more plainly than anything in the text.
  if (areFramedApart(band.sides, search)) return [{ ...band, facing: { read: 'columns', proven: true } }];
  const whole = readSides(band.sides, edges, search);
  const wholeBand = [{ ...band, ...(whole ? { facing: whole } : {}) }];
  const titles = findTitles(band.sides, search);
  const first = titles[0];
  if (first && first.top <= Math.min(...band.elements.map(({ box }) => box[1])) + 1) {
    // Standing above everything else, it cuts no text.
    return cutBand(band, [first]).flatMap((part) => settle(part, edges, lineHeight, search));
  }
  if (whole && isPlain(whole) && (whole.read !== 'rows' || titles.length === 0)) return wholeBand;
  const breaks = findBreaks(band, lineHeight).filter(({ top }) => !titles.some((title) => title.top <= top && title.bottom >= top));
  const attempts = [titles, breaks, [...titles, ...breaks]].flatMap((cuts) => readParts(band, cuts, edges, search) ?? []);
  const plain = attempts.find((attempt) => attempt.plain);
  if (plain) return plain.parts;
  return whole?.read === 'rows' || attempts.length > 0 && titles.length > 0 ? [{ ...band, facing: { read: 'doubt' } }] : wholeBand;
}

/** A title at the end of side-by-side text belongs to the full-width text that follows it. */
function takeTitle(group: Element[], next: Element, lineHeight: number): Element[] {
  const title: Element[] = [];
  for (let last = group.at(-1); last && !isRegion(last); last = group.at(-1)) {
    const isTitle = last.segment.size > (isRegion(next) ? lineHeight / 1.2 : next.segment.size) * 1.12 || last.segment.pieces.every(({ run }) => run.bold);
    const before = group.slice(0, -1);
    if (!isTitle || before.some(({ box }) => box[3] > last.box[1])) break;
    title.unshift(last);
    group.pop();
  }
  const [first] = title;
  const above = Math.max(...group.map(({ box }) => box[3]));
  // Bold words close under a column are its last line.
  if (first && group.length > 0 && first.box[1] - above < lineHeight * 0.5) {
    group.push(...title);
    return [];
  }
  return title;
}

/** The only line of a last column, which the file draws after the whole column before it. */
function isTail([left, right]: Sides, search: Search) {
  const [before, after] = [linesOf(left, search), linesOf(right, search)];
  return before.length >= 5 && after.length === 1 && after[0]!.text.length >= 10 && before.every(({ drawn }) => drawn.length > 0) &&
    Math.min(...after[0]!.drawn) > Math.max(...before.flatMap(({ drawn }) => drawn));
}

function splitAt(elements: readonly Element[], x: number, lineHeight: number, search: Search): Gutter | null {
  // Both columns run around a picture between them, which divides neither of them.
  const isIsland = (element: Element) => isRegion(element) && ([0, 1] as const).every((side) => elements.filter((other) =>
    !isRegion(other) && middleOf(other.box) > element.box[1] && middleOf(other.box) < element.box[3] &&
    (side === 0 ? other.box[2] < element.box[0] + lineHeight * 2 && other.box[2] < x + 1 : other.box[0] > element.box[2] - lineHeight * 2 && other.box[0] > x - 1)).length >= 3);
  const islands = new Set(elements.filter((element) => element.box[0] < x - 1 && element.box[2] > x + 1 && isIsland(element)));
  const passes = (element: Element) => !islands.has(element) && element.box[0] < x - 1 && element.box[2] > x + 1;
  // What stands level with a line across the gutter is a part of that line, such as its number.
  const spanningLines = elements.filter((element) => !isRegion(element) && passes(element));
  const crossing = new Set(elements.filter((element) => passes(element) ||
    (!isRegion(element) && spanningLines.some(({ box }) => verticallyAligned(box, element.box)))));
  const crosses = (element: Element) => crossing.has(element);
  const isLeft = (element: Element) => islands.has(element) || element.box[2] <= x + 1;
  // Raised numbers and tall letters make a line higher, which must not put it before its neighbour.
  const topOf = (element: Element) => isRegion(element) ? element.box[1] : middleOf(element.box) - element.segment.size / 2;
  const sorted = [...elements].sort((a, b) => topOf(a) - topOf(b));

  // Alternating runs of spanning content and side-by-side content, top to bottom.
  const groups: Element[][] = [[]];
  let spanning: Element | undefined;
  for (const element of sorted) {
    if (crosses(element)) {
      if (!spanning) groups.push(takeTitle(groups.at(-1)!, element, lineHeight));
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
  let farEdge = -Infinity;
  let tail = false;
  const bands: Band[] = [];
  for (const group of groups) {
    if (group.length === 0) continue;
    const band: Band = { elements: group, sides: null };
    bands.push(band);
    if (group.some(crosses)) continue;
    const sides: Sides = [group.filter(isLeft), group.filter((element) => !isLeft(element))];
    if (sides.some((side) => side.length === 0)) continue;
    const texts = sides.map((side) => side.filter((element) => !islands.has(element))) as Sides;
    if (texts.some((side) => side.length === 0)) continue;
    const [left, right] = texts.map((side) => unionAll(side.map(({ box }) => box))) as [Box, Box];
    if (overlap(left[1], left[3], right[1], right[3]) <= 0) continue;
    band.sides = sides;
    tail ||= isTail(sides, search);
    // A title with nothing beside it may end anywhere, so it says nothing about the gutter.
    const [faced, others] = ([[0, 1], [1, 0]] as const).map(([own, other]) => texts[own].filter(({ box }) =>
      texts[other].some((element) => overlap(box[1], box[3], element.box[1], element.box[3]) > lineHeight * 0.2))) as Sides;
    const [leftWeight, rightWeight] = [faced, others].map((side) =>
      side.reduce((total, element) => total + weightOf(element, lineHeight), 0)) as [number, number];
    facing += Math.min(leftWeight, rightWeight);
    leftEdge = Math.max(leftEdge, faced.length > 0 ? Math.max(...faced.map(({ box }) => box[2])) : left[2]);
    rightEdge = Math.min(rightEdge, right[0]);
    farEdge = Math.max(farEdge, right[2]);
  }
  // One or two lines can leave the same gap by chance, unless it is wider than any space or a number follows it.
  const isNumbered = elements.filter((element) => !isRegion(element) && Math.abs(element.box[0] - rightEdge) < 1 && enumerator.test(segmentText(element.segment))).length >= 2;
  const enough = isNumbered || rightEdge - leftEdge > lineHeight * 2.5 ? 2 : 3;
  return (facing >= enough || tail) && rightEdge - leftEdge >= lineHeight * 0.17 ? {
    x, bands, tail, edges: [leftEdge, farEdge],
    // A gap between words can run down several lines, but it is narrow and other lines cross it.
    score: facing * Math.min(1, 0.5 + (rightEdge - leftEdge) / lineHeight) - elements.filter(crosses).length * 2,
  } : null;
}

/** A picture with the few lines below it, which can be read before or after the text beside it. */
function isIllustration(side: readonly Element[], search: Search) {
  const lines = linesOf(side, search);
  return side.some((element) => isRegion(element) && !element.region.inline && lines.every(({ box, size }) =>
    middleOf(box) > element.box[3] && heightOf(element.box) > size * 5)) && lines.length <= 4;
}

/** Whether what stands side by side is text in columns or rows, and not a table or a list with its numbers. */
function isReadable({ bands, tail }: Gutter, search: Search) {
  const faced = bands.filter(({ sides }) => sides);
  // Boxes to tick down the right side belong to the questions on their left.
  const [plain, ticked] = ([0, 1] as const).map((side) => {
    const texts = faced.flatMap(({ sides }) => sides![side].flatMap((element) => isRegion(element) ? [] : [element.segment]));
    return texts.length > 0 ? texts.filter(startsWithMark).length / texts.length : 0;
  }) as [number, number];
  if (ticked >= 0.6 && plain < 0.4) return false;
  if (faced.some(({ facing }) => facing?.read === 'table')) return false;
  if (faced.some(({ facing }) => facing && facing.read !== 'either' && (facing.read !== 'columns' || facing.proven))) return true;
  // Text that runs beside a picture.
  if (tail || faced.some(({ sides }) => sides!.some((side, index) => (side.every(isRegion) || isIllustration(side, search)) && sides![1 - index]!.length >= 3))) return true;
  const facing = faced.reduce((total, { sides }) => total + Math.min(sides![0].length, sides![1].length), 0);
  return facing >= 2 && ([0, 1] as const).every((side) => {
    const texts = faced.flatMap(({ sides }) => sides![side].flatMap((element) => isRegion(element) ? [] : [segmentText(element.segment)]));
    return texts.length === 0 ? faced.some(({ sides }) => sides![side].some(isRegion)) : texts.length >= 2 && texts.join('').length / texts.length >= 10;
  });
}

/** The file draws the left side before the right one. A title across both may come at any time. */
function isDrawnInTurn(band: Band, search: Search) {
  if (!band.sides) return true;
  const [first, second] = band.sides.map((side) => linesOf(side, search).flatMap(({ drawn }) => drawn.slice(0, 1))) as [number[], number[]];
  const inTurn = first.reduce((total, left) => total + second.filter((right) => left < right).length, 0);
  return inTurn >= first.length * second.length * 0.9;
}

/** Lines of prose from margin to margin on both sides, or sides that the file draws one after the other. */
function isRunningText({ bands }: Gutter, search: Search) {
  const sides = ([0, 1] as const).map((side) => bands.flatMap((band) => band.sides ? linesOf(band.sides[side], search) : [])) as [Line[], Line[]];
  // Rows would begin their pictures and tables together.
  const tops = ([0, 1] as const).map((side) => bands.flatMap((band) => band.sides?.[side].filter((element) => isRegion(element) && !element.region.inline).map(({ box }) => box[1]) ?? []));
  if (tops.every((own) => own.length > 0) && !tops[0]!.some((top) => tops[1]!.some((other) => Math.abs(top - other) < 12))) return true;
  if (sides.some((lines) => lines.length < 4)) return false;
  const [before, after] = sides.map((lines) => lines.flatMap(({ drawn }) => drawn)) as [number[], number[]];
  return (before.length > 0 && after.length > 0 && bands.every((band) => isDrawnInTurn(band, search))) || sides.every((lines) => {
    const edge = Math.max(...lines.map(({ box }) => box[2]));
    const start = Math.min(...lines.map(({ box }) => box[0]));
    const full = lines.filter(({ box }) => edge - box[2] < (edge - start) * 0.2).length;
    return full >= lines.length * 0.5 && lines.reduce((total, { text }) => total + text.length, 0) / lines.length >= 20;
  });
}

function findGutter(elements: readonly Element[], search: Search): Gutter | null {
  const key = keyOf(elements, search);
  let gutter = search.known.get(key);
  if (gutter === undefined) {
    search.left -= 1 + elements.length / 50;
    gutter = search.left > 0 ? chooseGutter(elements, search) : null;
    search.known.set(key, gutter);
  }
  return gutter;
}

function chooseGutter(elements: readonly Element[], search: Search): Gutter | null {
  const segments = elements.flatMap((element) => isRegion(element) ? [] : [element.segment]);
  if (segments.length < 4) return null;
  const lineHeight = median(segments.map((segment) => segment.size)) * 1.2;
  const starts = new Map<number, { left: number; count: number }>();
  for (const { box } of elements) {
    const key = Math.round(box[0] / 2);
    const known = starts.get(key);
    starts.set(key, { left: Math.min(box[0], known?.left ?? Infinity), count: (known?.count ?? 0) + 1 });
  }
  const candidates = [...starts].sort(([a, { count: first }], [b, { count: second }]) => second - first || a - b).slice(0, 24);
  const gutters = candidates.flatMap(([, { left }]) => splitAt(elements, left - 1.5, lineHeight, search) ?? [])
    .sort((a, b) => b.score - a.score);
  for (const gutter of gutters) {
    const settled = { ...gutter, bands: gutter.bands.flatMap((band) => settle(band, gutter.edges, lineHeight, search)) };
    if (!isReadable(settled, search)) continue;
    const trusted = isRunningText(settled, search);
    // In a file that draws its columns in turn, paragraphs that begin side by side do so by chance.
    if (trusted) for (const band of settled.bands) if (band.facing?.read === 'doubt' && isDrawnInTurn(band, search)) band.facing = { read: 'columns', proven: true };
    return { ...settled, trusted };
  }
  return null;
}

/**
 * The last line of the text beside a picture on the left can stand below the picture, where it
 * looks like a caption. It begins inside a sentence, and the file has it after the text beside.
 */
function takeLastLine([left, right]: Sides, search: Search): Element[][] {
  const lines = left.flatMap((element) => isRegion(element) ? [] : [element]);
  if (lines.length === 0 || !isIllustration(left, search)) return [left, right];
  const orders = (side: readonly Element[]) => side.flatMap((element) => elementPieces(element).map(({ order }) => order));
  const follows = Math.min(...orders(lines)) > Math.max(...orders(right));
  if (!follows || !/^\p{Ll}/u.test(linesOf(lines, search)[0]!.text)) return [left, right];
  return [left.filter((element) => !lines.some((line) => line === element)), right, lines];
}

/** Cells of rows that are read across, in reading order. */
function readAcross([left, right]: Sides, tops: readonly number[], search: Search): Leaf[] {
  const elements = [...left, ...right];
  // Rows of three or more cells are a table.
  if (findGutter(left, search) || findGutter(right, search)) return [asPicture(elements, 'table')];
  const rowOf = ({ box }: Element) => Math.max(0, tops.filter((top) => top <= middleOf(box)).length - 1);
  const isRtl = isRightToLeft(elements.map((element) => isRegion(element) ? '' : segmentText(element.segment)).join(' '));
  return tops.flatMap((_, row) => {
    const cells = (isRtl ? [right, left] : [left, right]).map((side) => side.filter((element) => rowOf(element) === row));
    const isNumber = cells[0]!.length === 1 && cells[0]!.every((element) => !isRegion(element) && isBare(segmentText(element.segment)));
    return (isNumber ? [cells.flat()] : cells).flatMap((own): Leaf[] => own.length > 0 ? [{ elements: own, cell: true }] : []);
  });
}

function asPicture(elements: readonly Element[], kind: 'table' | 'unknown'): Leaf {
  const box = unionAll(elements.map((element) => element.box));
  const pieces = elements.flatMap(elementPieces);
  return { elements: [{ box, region: { kind, box, pieces } }] };
}

/** Column regions in reading order, or null when the page is too scattered to trust one. */
export function orderElements(elements: Element[], frames: readonly Box[] = []): ReadingOrder | null {
  const search: Search = { known: new Map(), lines: new Map(), ids: new Map(elements.map((element, index) => [element, index])), frames, left: maxGroups, doubts: 0 };
  const order = orderGroup(elements, search, 0);
  // A page in many loose parts that nothing puts in order is better seen than read.
  return search.left > 0 && !(order?.doubtful && order.leaves.length > 12) ? order : null;
}

const isRecognized = ({ segments }: Row) => segments[0]!.pieces[0]!.run.origin === 'ocr';

/**
 * Whether a column goes on where the text before it did not stop, or stops where the next one does
 * not go on. Either shows that something else belongs between them. Notes in other type may stand there.
 */
export function hasLooseEnds({ leaves }: ReadingOrder) {
  const texts = leaves.filter(({ cell }) => !cell).map(({ elements }) => toRows(elements.flatMap((element) => isRegion(element) ? [] : [element.segment])))
    .filter((rows) => rows.length > 0);
  const isLong = (text: string) => text.split(' ').length >= 4;
  return texts.some((rows, index) => {
    const before = texts[index - 1]?.at(-1);
    if (!before || Math.abs(before.size - rows[0]!.size) > before.size * (isRecognized(before) ? 0.15 : 0.05)) return false;
    const [last, first] = [before.text, rows[0]!.text];
    return (isLong(last) && isLong(first) && /^\p{Ll}{2}/u.test(first) && /[.!?]["'”’)\]]*$/.test(last)) || (/\p{Ll}[-\u00ad]$/u.test(last) && /^\p{Lu}\p{Ll}/u.test(first));
  });
}

function orderGroup(elements: Element[], search: Search, depth: number): ReadingOrder | null {
  const gutter = depth < 6 ? findGutter(elements, search) : null;
  if (!gutter) return { leaves: elements.length > 0 ? [{ elements }] : [], doubtful: false };
  const { bands, trusted } = gutter;
  // A picture beside text can be shown before or after it, and the text of a single label follows it either way.
  const isGuess = ({ sides, facing }: Band) => sides !== null && !trusted && !sides.some((side) => side.every(isRegion) || isIllustration(side, search)) && !(facing === undefined && readRow(sides, search)?.read === 'rows') && (!facing || (facing.read === 'columns' && !facing.proven));
  search.doubts += bands.filter((band) => isGuess(band) || band.facing?.read === 'doubt').length;
  if (search.doubts > 5) return null;
  const order: ReadingOrder = { leaves: [], doubtful: false };
  for (const part of bands) {
    const { elements: band, sides, facing } = part;
    order.doubtful ||= isGuess(part);
    if (sides && facing?.read === 'rows') {
      order.leaves.push(...readAcross(sides, facing.tops, search));
      continue;
    }
    if (sides && facing?.read === 'doubt') {
      order.leaves.push(asPicture(band, 'unknown'));
      continue;
    }
    for (const side of sides ? takeLastLine(sides, search) : [band]) {
      if (side.length === 0) continue;
      const inner = side.length < elements.length ? orderGroup(side, search, depth + 1) : { leaves: [{ elements: side }], doubtful: false };
      if (!inner) return null;
      order.leaves.push(...inner.leaves);
      order.doubtful ||= inner.doubtful;
    }
  }
  return order;
}
