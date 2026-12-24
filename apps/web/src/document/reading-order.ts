import { heightOf, median, middleOf, overlap, unionAll } from './geometry.ts';
import type { Box } from './geometry.ts';
import { isKey, isSpaced, readFacing, usualPitches } from './facing.ts';
import type { Facing, Line } from './facing.ts';
import { isRegion, piecesOf, segmentText, startsWithMark, toRows, verticallyAligned } from './layout.ts';
import type { Element, Leaf } from './layout.ts';
import { isRightToLeft, listMarker } from './text.ts';

type Sides = [left: Element[], right: Element[]];
/** A stretch of the page from top to bottom. Without sides, nothing stands beside anything else. */
type Band = { elements: Element[]; sides: Sides | null; facing?: Facing };
/** The right margins of both sides, which one short row does not show. */
type Edges = readonly [left: number, right: number];
type Gutter = { x: number; score: number; bands: Band[]; edges: Edges; tail: boolean };

/** Scattered text can be divided in very many ways, so each group is judged once and only so many are. */
type Search = {
  known: Map<string, Gutter | null>;
  /** Groups are put into lines again and again while their gutters are compared. */
  lines: Map<string, Line[]>;
  ids: Map<Element, number>;
  left: number;
};
const keyOf = (elements: readonly Element[], { ids }: Search) => elements.map((element) => ids.get(element)!).sort((a, b) => a - b).join();
const maxGroups = 200;

export type ReadingOrder = {
  leaves: Leaf[];
  /** Some part could be read in two ways and is kept as a picture. */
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

function readSides([left, right]: Sides, edges: Edges, search: Search): Facing | null {
  const [near, far] = [linesOf(nearest(left, 'left', search), search), linesOf(nearest(right, 'right', search), search)];
  if (near.length < 2 || far.length < 2) return null;
  const count = (lines: readonly Line[], test: (text: string) => boolean) => lines.filter(({ text }) => test(text)).length / lines.length;
  if (count(near, isBare) > 0.25 || count(far, isBare) > 0.25 || count(far, hasLetters) < 0.5) return null;
  const edge = (lines: readonly Line[]) => Math.max(...lines.map(({ box }) => box[2]));
  const isWhole = edge(far) >= Math.max(...right.map(({ box }) => box[2])) - 1;
  const facing = readFacing(near, far, [edges[0], isWhole ? edges[1] : edge(far)]);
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

/** Reads each band, and tries whether titles or white space inside a band make its rows plain. */
function settle(band: Band, edges: Edges, lineHeight: number, search: Search): Band[] {
  if (!band.sides) return [band];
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
  const crosses = ({ box }: Element) => box[0] < x - 1 && box[2] > x + 1;
  const isLeft = ({ box }: Element) => box[2] <= x + 1;
  const sorted = [...elements].sort((a, b) => a.box[1] - b.box[1]);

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
  let beside = 0;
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
    const [left, right] = sides.map((side) => unionAll(side.map(({ box }) => box))) as [Box, Box];
    if (overlap(left[1], left[3], right[1], right[3]) <= 0) continue;
    band.sides = sides;
    tail ||= isTail(sides, search);
    const [leftWeight, rightWeight] = sides.map((side) =>
      side.reduce((total, element) => total + weightOf(element, lineHeight), 0)) as [number, number];
    facing += Math.min(leftWeight, rightWeight);
    // A title with nothing beside it may end anywhere, so it says nothing about the gutter.
    const faced = sides[0].filter(({ box }) => sides[1].some((other) => overlap(box[1], box[3], other.box[1], other.box[3]) > 0));
    if (beside < 2) beside += faced.filter(({ box }) => sides[1].some((other) => verticallyAligned(box, other.box))).length;
    leftEdge = Math.max(leftEdge, faced.length > 0 ? Math.max(...faced.map(({ box }) => box[2])) : left[2]);
    rightEdge = Math.min(rightEdge, right[0]);
    farEdge = Math.max(farEdge, right[2]);
  }
  return (facing >= 2 || beside >= 2 || tail) && rightEdge - leftEdge >= lineHeight * 0.17 ? {
    x, bands, tail, edges: [leftEdge, farEdge],
    // A gap between words can run down several lines, but it is narrow and other lines cross it.
    score: facing * Math.min(1, 0.5 + (rightEdge - leftEdge) / lineHeight) - elements.filter(crosses).length * 2,
  } : null;
}

/** Whether what stands side by side is text in columns or rows, and not a table or a list with its numbers. */
function isReadable({ bands, tail }: Gutter) {
  const faced = bands.filter(({ sides }) => sides);
  // Boxes to tick down the right side belong to the questions on their left.
  const [plain, ticked] = ([0, 1] as const).map((side) => {
    const texts = faced.flatMap(({ sides }) => sides![side].flatMap((element) => isRegion(element) ? [] : [element.segment]));
    return texts.length > 0 ? texts.filter(startsWithMark).length / texts.length : 0;
  }) as [number, number];
  if (ticked >= 0.6 && plain < 0.4) return false;
  if (faced.some(({ facing }) => facing?.read === 'table')) return false;
  if (faced.some(({ facing }) => facing && facing.read !== 'either' && (facing.read !== 'columns' || facing.proven))) return true;
  if (tail) return true;
  const facing = faced.reduce((total, { sides }) => total + Math.min(sides![0].length, sides![1].length), 0);
  return facing >= 2 && ([0, 1] as const).every((side) => {
    const texts = faced.flatMap(({ sides }) => sides![side].flatMap((element) => isRegion(element) ? [] : [segmentText(element.segment)]));
    return texts.length === 0 ? faced.some(({ sides }) => sides![side].some(isRegion)) : texts.length >= 2 && texts.join('').length / texts.length >= 10;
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
  for (const { box } of segments) {
    const key = Math.round(box[0] / 2);
    const known = starts.get(key);
    starts.set(key, { left: Math.min(box[0], known?.left ?? Infinity), count: (known?.count ?? 0) + 1 });
  }
  const candidates = [...starts].sort(([a, { count: first }], [b, { count: second }]) => second - first || a - b).slice(0, 24);
  const gutters = candidates.flatMap(([, { left }]) => splitAt(elements, left - 1.5, lineHeight, search) ?? [])
    .sort((a, b) => b.score - a.score);
  for (const gutter of gutters) {
    const settled = { ...gutter, bands: gutter.bands.flatMap((band) => settle(band, gutter.edges, lineHeight, search)) };
    if (isReadable(settled)) return settled;
  }
  return null;
}

/** Cells of rows that are read across, in reading order. */
function readAcross([left, right]: Sides, tops: readonly number[], search: Search): Leaf[] {
  const elements = [...left, ...right];
  // Rows of three or more cells are a table.
  if (findGutter(left, search) || findGutter(right, search)) return [asPicture(elements, 'table')];
  const rowOf = ({ box }: Element) => Math.max(0, tops.filter((top) => top <= middleOf(box)).length - 1);
  const isRtl = isRightToLeft(elements.map((element) => isRegion(element) ? '' : segmentText(element.segment)).join(' '));
  return tops.flatMap((_, row) => (isRtl ? [right, left] : [left, right]).flatMap((side): Leaf[] => {
    const own = side.filter((element) => rowOf(element) === row);
    return own.length > 0 ? [{ elements: own, cell: true }] : [];
  }));
}

function asPicture(elements: readonly Element[], kind: 'table' | 'unknown'): Leaf {
  const box = unionAll(elements.map((element) => element.box));
  const pieces = elements.flatMap((element) => isRegion(element) ? element.region.pieces : piecesOf(element.segment));
  return { elements: [{ box, region: { kind, box, pieces } }] };
}

/** Column regions in reading order, or null when the page is too scattered to trust one. */
export function orderElements(elements: Element[]): ReadingOrder | null {
  const search: Search = { known: new Map(), lines: new Map(), ids: new Map(elements.map((element, index) => [element, index])), left: maxGroups };
  const order = orderGroup(elements, search, 0);
  return search.left > 0 ? order : null;
}

function orderGroup(elements: Element[], search: Search, depth: number): ReadingOrder | null {
  const gutter = depth < 6 ? findGutter(elements, search) : null;
  if (!gutter) return { leaves: elements.length > 0 ? [{ elements }] : [], doubtful: false };
  const { bands } = gutter;
  if (bands.filter(({ sides, facing }) => sides && (!facing || facing.read === 'doubt' || (facing.read === 'columns' && !facing.proven))).length > 5) return null;
  const order: ReadingOrder = { leaves: [], doubtful: false };
  for (const { elements: band, sides, facing } of bands) {
    if (sides && facing?.read === 'rows') {
      order.leaves.push(...readAcross(sides, facing.tops, search));
      continue;
    }
    if (sides && facing?.read === 'doubt') {
      order.leaves.push(asPicture(band, 'unknown'));
      order.doubtful = true;
      continue;
    }
    for (const part of sides ?? [band]) {
      if (part.length === 0) continue;
      const inner = part.length < elements.length ? orderGroup(part, search, depth + 1) : { leaves: [{ elements: part }], doubtful: false };
      if (!inner) return null;
      order.leaves.push(...inner.leaves);
      order.doubtful ||= inner.doubtful;
    }
  }
  return order;
}
