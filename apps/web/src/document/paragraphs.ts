import { areaOf, centerInside, heightOf, median, middleOf, overlap, overlapArea, unionAll, widthOf } from './geometry.ts';
import type { Box } from './geometry.ts';
import { isOptions, isRegion, isTabular, joinRegions, piecesOf, segmentText, startsWithMark, toRows } from './layout.ts';
import type { Leaf, Region, Row, Segment } from './layout.ts';
import { isCaption } from './figures.ts';
import { belongsToEquation, findLetterGrid, findPlainTable, isEquation, isFormulaPart, isWordless, isWordlessFormula } from './regions.ts';
import { endsSentence, enumerator, isMonospaced } from './text.ts';

export type TextDraft = {
  kind: 'text';
  type: 'heading' | 'paragraph' | 'listItem' | 'caption';
  pageIndex: number;
  /** Source rows with their page, because a paragraph may continue on the next one. */
  rows: { row: Row; pageIndex: number }[];
  size: number;
  /** First text of its column or directly after a region, where a paragraph may resume. */
  resumes: boolean;
  /** Its indent shows that nothing before it goes on here. */
  startsNew: boolean;
  /** The last line runs to the right margin, so the paragraph may not be finished. */
  full: boolean;
  /** The last line comes close enough to the margin for unjustified text to go on. */
  nearlyFull: boolean;
  isolated: boolean;
  /** A cell of rows that are read across. */
  cell: boolean;
};
export type RegionDraft = {
  kind: 'region';
  region: Region;
  pageIndex: number;
  /** The complete source page, shown because its layout is not trusted. */
  wholePage?: true;
};
export type Draft = TextDraft | RegionDraft;

export type ColumnEdges = {
  left: number;
  right: number;
  rows: number;
  pageIndex: number;
  /** Set when a single line says nothing about where its column ends. */
  unknown?: true;
};
type Item = { row: Row } | { region: Region } | { caption: Row[]; box: Box };
export const boxOf = (item: Item) => 'row' in item ? item.row.box : 'region' in item ? item.region.box : item.box;
export type Column = {
  items: Item[];
  edges: ColumnEdges;
  pitches: number[];
  pageIndex: number;
  /** Bullets that were drawn instead of typed. */
  marks: readonly Box[];
  /** Pictures of the page, which the lines beside them run around. */
  pictures: readonly Box[];
  cell: boolean;
  /** Some lines have wide gaps, and nothing shows that they are read across. */
  gapped: boolean;
};

/** The end of an entry of a contents page. */
const leadsToPage = /(?:[.·…]\s?){4,}\s?(?:\d{1,5}(?: [A-Z])?|[ivxlc]{1,7})$/i;
const bullet = /^[•◦▪▸‣●○■□–—*·\p{Co}-]\s+\S/u;
const dash = /^[–—-]\s/;
const capitalLetter = /^([A-Z])\.\s+\S/;

/** "J. Harlow" begins with an initial. A list has an A, or at least three letters in a row. */
function isInitial(row: Row, rows: readonly Row[]) {
  const code = capitalLetter.exec(row.text)?.[1]?.charCodeAt(0);
  if (code === undefined) return false;
  const letters = new Set(rows.flatMap(({ text }) => capitalLetter.exec(text)?.[1]?.charCodeAt(0) ?? []));
  let [first, last] = [code, code];
  while (letters.has(first - 1)) first -= 1;
  while (letters.has(last + 1)) last += 1;
  return !(last - first >= 2 || (first === 65 && last > first));
}

function sameSize(a: number, b: number, tolerance: number) {
  return Math.max(a, b) <= Math.min(a, b) * tolerance;
}

const isRecognizedSegment = ({ pieces }: Segment) => pieces[0]!.run.origin === 'ocr';
export const isRecognized = ({ segments }: Row) => isRecognizedSegment(segments[0]!);

/** OCR line heights are estimates, so only large differences mean anything there. */
export const sizeTolerance = (row: Row) => isRecognized(row) ? 1.25 : 1.12;
export const isDisplaySize = (row: Row, size: number, bodySize: number) => size >= bodySize * (isRecognized(row) ? 1.3 : 1.15);

/** Puts a large initial back in front of its first word. Its lines then share one left edge. */
function placeDropCaps(segments: readonly Segment[], bodySize: number): Row[] {
  // Recognition may give the initial and the rest of its word one box.
  const isCap = (segment: Segment) => segment.size >= bodySize * 1.8 &&
    (isRecognizedSegment(segment) ? /^["“‘]?\p{Lu}+$/u : /^["“‘]?\p{Lu}$/u).test(segmentText(segment));
  const caps = segments.filter(isCap);
  if (caps.length === 0) return toRows(segments);
  const rows = toRows(segments.filter((segment) => !caps.includes(segment)));
  const loose: Segment[] = [];
  for (const cap of caps) {
    const isWord = /\p{L}{2}/u.test(segmentText(cap));
    const goesOn = isWord && rows.find(({ segments: [segment] }) => segment!.pieces[0]!.order === cap.pieces.at(-1)!.order + 1);
    if (goesOn) {
      goesOn.segments[0]!.pieces.unshift(...cap.pieces);
      goesOn.text = `${segmentText(cap)} ${goesOn.text}`;
      for (const row of rows) {
        const isBeside = row === goesOn || (middleOf(row.box) > cap.box[1] && middleOf(row.box) < cap.box[3] && row.box[0] < cap.box[2] + bodySize * 1.5);
        if (isBeside) row.box = [cap.box[0], row.box[1], row.box[2], row.box[3]];
      }
      continue;
    }
    const beside = rows.filter(({ box }) => box[3] > cap.box[1] && box[1] < cap.box[3] &&
      box[0] >= cap.box[2] - bodySize * 0.5 && box[0] < cap.box[2] + bodySize * 1.5);
    const first = beside[0];
    if (isWord || !first || beside.length < 2) {
      loose.push(cap);
      continue;
    }
    for (const piece of cap.pieces) piece.dropCap = true;
    first.segments[0]!.pieces.unshift(...cap.pieces);
    first.text = segmentText(cap) + first.text;
    for (const row of beside) row.box = [cap.box[0], row.box[1], row.box[2], row.box[3]];
  }
  return [...rows, ...toRows(loose)].sort((a, b) => middleOf(a.box) - middleOf(b.box));
}

/** Consecutive lines in a typewriter face, whose line breaks and indents carry meaning. */
function findCode(rows: readonly Row[], start: number) {
  let end = start;
  while (end < rows.length && isMonospaced(rows[end]!) && (end === start ||
    middleOf(rows[end]!.box) - middleOf(rows[end - 1]!.box) < rows[end]!.size * 3.2)) end += 1;
  return end - start >= 2 ? end : null;
}

/** A line of nothing but symbols and names of functions around a fraction is one formula. */
function asFormula(row: Row): Region | null {
  const inline = row.segments.flatMap(({ inline: own = [] }) => own);
  const rest = row.text.replace(/\p{L}+(?=\s?\()/gu, '');
  if (!inline.some(({ inline: kind }) => kind === 'fraction') || !isWordlessFormula(rest)) return null;
  return { kind: 'equation', box: unionAll([row.box, ...inline.map(({ box }) => box)]), pieces: row.segments.flatMap(piecesOf) };
}

const isOnlyBrackets = ({ text }: Row) => /^[\s()[\]{}|√]+$/.test(text);

/**
 * Tall brackets stand on a baseline of their own and hang down from it. Without them their formula
 * would read as a different one, so it is shown as it is printed. Takes these rows out of the others.
 */
function takeTallFormulas(rows: Row[]): Region[] {
  const found: Region[] = [];
  for (const brackets of rows.filter(isOnlyBrackets)) {
    const around = rows.filter(({ text, box, size }) => /[=<>≤≥⩽⩾≈≠≡∼+−]/.test(text) && isWordlessFormula(text) &&
      overlap(box[1], box[3], brackets.box[1], brackets.box[3] + brackets.size) > size * 0.6 && overlap(box[0], box[2], brackets.box[0], brackets.box[2]) > 0);
    if (around.length === 0) continue;
    const own = [...around, brackets];
    for (const row of own) rows.splice(rows.indexOf(row), 1);
    const inline = own.flatMap(({ segments }) => segments.flatMap((segment) => segment.inline ?? []));
    found.push({
      kind: 'equation', box: unionAll([...own, ...inline].map(({ box }) => box)), pieces: own.flatMap(({ segments }) => segments.flatMap(piecesOf)),
    });
  }
  return found;
}

const atMargin = /^(?:\(\d{1,3}(?:\.\d+)?[a-z]?\)|[^\p{L}\p{N}\s]{1,2})$/u;

/** Formulas side by side, or a line with its number, a sign or the end mark of a proof at the margin. */
function isReadAcross({ segments }: Row) {
  const texts = segments.map(segmentText);
  if (texts.length === 2 && atMargin.test(texts[1]!)) return true;
  return texts.some((text) => /[=<>≤≥⩽⩾≈≠≡∝→:]/.test(text)) && texts.every((text) => isWordless(text) || atMargin.test(text));
}

/** Words that stand on top of each other. Neighbours touch at most. */
function hasMixedWords({ segments }: Row) {
  const words = segments.flatMap(({ pieces }) => pieces).filter(({ text }) => /[\p{L}\p{N}]{2}/u.test(text));
  return words.some((word, index) => words.slice(index + 1).some((other) =>
    overlapArea(word.box, other.box) > Math.min(areaOf(word.box), areaOf(other.box)) * 0.5));
}

/** Whether a word of the line stands at the end of the next one, and not only in its own. */
const reachesInto = ({ segments }: Row, beside: Row) => segments.flatMap(({ pieces }) => pieces).some(({ box, size }) =>
  overlap(box[1], box[3], beside.box[1], beside.box[3]) > heightOf(beside.box) * 0.5 &&
  Math.max(beside.box[0] - box[2], box[0] - beside.box[2]) > -size && Math.max(beside.box[0] - box[2], box[0] - beside.box[2]) < size * 1.6);

/** Merges a leaf's segments into rows. Null when the rows look like columns nobody could separate. */
export function readColumn(
  leaf: Leaf, pageIndex: number, bodySize: number,
  { marks, pictures, isTyped }: Pick<Column, 'marks' | 'pictures'> & {
    /** The document as a whole is set in a typewriter face, so its lines are prose and no code sample. */
    isTyped: boolean;
  },
): Column | null {
  const rows = placeDropCaps(leaf.elements.flatMap((element) => isRegion(element) ? [] : [element.segment]), bodySize);
  const regions: Region[] = leaf.elements.flatMap((element) => isRegion(element) ? [element.region] : []);
  const captions = new Map(leaf.elements.flatMap((element) => isRegion(element) && element.caption ? [[element.region, toRows(element.caption)] as const] : []));
  // Recognition read two lines as one and mixed their words.
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (!isRecognized(rows[index]!) || !hasMixedWords(rows[index]!)) continue;
    const mixed = [rows[index]!];
    // The box of a word with a stroke of a pen on it can reach into the line it belongs to.
    for (const beside of [rows[index - 1], rows[index + 1]]) if (beside && reachesInto(mixed[0]!, beside)) mixed.push(beside);
    mixed.sort((a, b) => a.box[1] - b.box[1]);
    rows.splice(rows.indexOf(mixed[0]!), mixed.length);
    index = Math.min(index, rows.length);
    regions.push({ kind: 'unknown', box: unionAll(mixed.map(({ box }) => box)), pieces: mixed.flatMap(({ segments }) => segments.flatMap(piecesOf)), isText: 'prose' });
  }
  const kept: Row[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const code = isTyped ? null : findCode(rows, index);
    const end = code ?? findLetterGrid(rows, index) ?? findPlainTable(rows, index, bodySize);
    if (end === null) {
      kept.push(rows[index]!);
      continue;
    }
    const cells = rows.slice(index, end);
    regions.push({
      kind: code ? 'unknown' : 'table',
      box: unionAll(cells.map(({ box }) => box)),
      pieces: cells.flatMap(({ segments }) => segments.flatMap(piecesOf)),
      ...(code ? { isText: 'code' as const } : {}),
    });
    index = end - 1;
  }
  const ambiguous = kept.filter((row) => !isOptions(row) && row.segments.some((segment, index, segments) => {
    const next = segments[index + 1];
    if (!next || next.box[0] - segment.box[2] < row.size * 2.5) return false;
    return !/^[\d.\sivxlc]+$/i.test(segmentText(next)) && segmentText(segment).length > 4;
  }));
  if (ambiguous.length >= 3 && ambiguous.length >= kept.length * 0.25 && !kept.every((row) => row.segments.length === 1)) {
    if (!isTabular(ambiguous) || ambiguous.length < kept.length) return null;
    regions.push({ kind: 'table', box: unionAll(kept.map(({ box }) => box)), pieces: kept.flatMap(({ segments }) => segments.flatMap(piecesOf)) });
    kept.length = 0;
    ambiguous.length = 0;
  }

  // The empty cells or the frame of a scanned table are found apart from its words.
  for (const table of regions.filter(({ kind }) => kind === 'table')) {
    for (const part of regions.filter(({ kind, pieces }) => kind === 'figure' && pieces.length === 0)) {
      const shared = overlap(table.box[1], table.box[3], part.box[1], part.box[3]);
      const apart = Math.max(part.box[0] - table.box[2], table.box[0] - part.box[2]);
      if (shared < Math.max(heightOf(table.box), heightOf(part.box)) * 0.7 || apart > bodySize) continue;
      table.box = unionAll([table.box, part.box]);
      regions.splice(regions.indexOf(part), 1);
    }
  }

  const lines = [...kept];
  regions.push(...takeTallFormulas(lines));
  const items = [
    ...lines.map((row): Item => {
      const region = asFormula(row);
      return region ? { region } : { row };
    }),
    ...regions.map((region): Item => ({ region })),
  ].sort((a, b) => middleOf(boxOf(a)) - middleOf(boxOf(b))).flatMap((item): Item[] => {
    const caption = 'region' in item && captions.get(item.region);
    return caption ? [item, { caption, box: unionAll(caption.map(({ box }) => box)) }] : [item];
  });

  const lefts = new Map<number, number>();
  for (const { box } of kept) lefts.set(Math.round(box[0] / 3), (lefts.get(Math.round(box[0] / 3)) ?? 0) + 1);
  const common = [...lefts].filter(([, count]) => count >= kept.length * 0.25).map(([bin]) => bin);
  const bin = Math.min(...common);
  const left = common.length > 0
    ? Math.min(...kept.filter(({ box }) => Math.abs(Math.round(box[0] / 3) - bin) <= 1).map(({ box }) => box[0]))
    : Math.min(...kept.map(({ box }) => box[0]));
  let textRight = Math.max(...kept.map(({ box }) => box[2]));
  // One line that reaches far beyond an edge that others share, such as a page title at the foot, has no part in the margin.
  const within = Math.max(...kept.filter(({ box, size }) => box[2] < textRight - size * 3).map(({ box }) => box[2]));
  const beyond = kept.filter(({ box }) => box[2] > within);
  if (beyond.length === 1 && kept.filter(({ box, size }) => box[2] > within - size * 0.5).length >= 5) textRight = within;
  const reaching = kept.filter(({ box, size }) => box[2] > textRight - size * 0.5).length;
  // Several lines show the margin themselves. Otherwise a figure is better evidence than one line.
  const right = reaching >= 2 || kept.length >= 4 ? textRight : Math.max(textRight, ...regions.flatMap(({ kind, box }) => kind === 'unknown' ? [] : [box[2]]));
  const pitches: number[] = [];
  for (const [index, row] of kept.entries()) {
    const next = kept[index + 1];
    if (next && sameSize(row.size, next.size, isRecognized(row) ? 1.2 : 1.05)) pitches.push((middleOf(next.box) - middleOf(row.box)) / row.size);
  }
  return {
    items, edges: { left, right, rows: kept.length, pageIndex }, pitches, pageIndex, marks, pictures, cell: leaf.cell === true,
    gapped: ambiguous.filter((row) => !isReadAcross(row)).length > 1,
  };
}

/** A column of one or two lines cannot show its own margins, so borrow them from a longer one. */
export function settleEdges(edges: ColumnEdges, all: readonly ColumnEdges[], bodySize: number): ColumnEdges {
  // Text spanning both columns starts at the same edge as the left one, so widths must agree too.
  const reach = edges.right + (edges.right - edges.left) * 0.2;
  const right = Math.max(edges.right, ...all.filter((other) => other.pageIndex === edges.pageIndex &&
    Math.abs(other.left - edges.left) <= 3 && other.right <= reach).map((other) => other.right));
  if (edges.rows >= 4) return { ...edges, right };
  const long = all.filter((other) => other.rows >= 8 && other.left <= edges.left + 3 && edges.left - other.left < bodySize * 4 &&
    edges.right <= other.right + bodySize);
  if (long.length === 0) return { ...edges, right, ...(edges.rows < 2 && right === edges.right ? { unknown: true as const } : {}) };
  const nearest = long.reduce((a, b) => edges.left - b.left < edges.left - a.left ? b : a);
  return { ...edges, left: Math.min(edges.left, nearest.left), right: Math.max(right, nearest.right) };
}

function firstWordWidth(row: Row) {
  const first = row.text.split(' ', 1)[0]!.length;
  return widthOf(row.box) * first / Math.max(1, row.text.length);
}

/** Where the text after a short term begins, which its other lines can be indented to. */
function hangingStart({ segments, size }: Row) {
  const pieces = segments.flatMap((segment) => segment.pieces);
  let length = 0;
  for (const [index, piece] of pieces.entries()) {
    const before = pieces[index - 1];
    if (before && piece.box[0] - before.box[2] > size * 0.8) return piece.box[0];
    length += piece.text.length;
    if (length > 24) return null;
  }
  return null;
}

type Hanging = {
  entry: number;
  further: number;
  /** Every line at the edge begins an entry, also after one that fills its only line. */
  onlyEntries: boolean;
};

/**
 * Where entries begin and their further lines go on, as in a glossary or a list of works. Such
 * lines follow a full line, while the first line of a paragraph mostly follows a short one.
 */
function findHanging(rows: readonly Row[], right: number): Hanging | null {
  const size = median(rows.map((row) => row.size));
  const at = (x: number) => (row: Row | undefined) => row !== undefined && Math.abs(row.box[0] - x) < size * 0.4;
  const lefts = rows.map(({ box }) => box[0]).filter((x) => rows.filter(at(x)).length >= 3);
  const entry = Math.min(...lefts);
  const further = median(lefts.filter((x) => x - entry > size * 0.8));
  const [isEntry, isFurther] = [at(entry), at(further)];
  const later = rows.flatMap((row, index) => index > 0 && isFurther(row) ? [index] : []);
  const followsFull = later.filter((index) => rows[index - 1]!.box[2] + firstWordWidth(rows[index]!) > right - size * 1.5);
  if (later.length < 3 || later.length + rows.filter(isEntry).length < rows.length * 0.8 || followsFull.length < later.length * 0.8) return null;
  // One indented line after a full one can be a paragraph of its own. Two in turn, or many, cannot.
  if (later.length < 5 && !later.some((index) => isFurther(rows[index - 1]))) return null;
  const first = rows.flatMap((row, index) => isEntry(row) ? [index] : []);
  const proven = first.filter((index) => index === 0 || isFurther(rows[index - 1]) || isFurther(rows[index + 1]) || endsSentence(rows[index - 1]!.text));
  return { entry, further, onlyEntries: proven.length >= first.length * 0.7 };
}

/** Bounds, exponents and roots of a tall formula stand on lines of their own. */
function joinFormulaParts(drafts: readonly Draft[], bodySize: number) {
  const joined: Draft[] = [];
  const isPart = (draft: Draft) => draft.kind === 'region' ? draft.region.kind === 'equation'
    : draft.rows.length === 1 && isFormulaPart(draft.rows[0]!.row.text);
  /** Level with each other, or one right under the other as below the bar of a fraction or a root. */
  const isTouching = (a: Box, b: Box) => {
    const shared = overlap(a[1], a[3], b[1], b[3]);
    const [narrow, wide] = widthOf(a) < widthOf(b) ? [a, b] : [b, a];
    return shared >= bodySize * 0.15 || (shared > -bodySize * 0.25 && narrow[0] > wide[0] - bodySize && narrow[2] < wide[2] + bodySize);
  };
  /** No line of text stands within the height and width of a formula, whatever it says. */
  const isWithin = (own: Draft, formula: Draft) => {
    if (own.kind === 'region' || own.rows.length !== 1 || formula.kind !== 'region' || formula.region.kind !== 'equation') return false;
    const [box, around] = [own.rows[0]!.row.box, formula.region.box];
    return overlap(box[1], box[3], around[1], around[3]) > bodySize * 0.05 && box[0] > around[0] && box[2] < around[2];
  };
  const boxOfDraft = (draft: Draft) => draft.kind === 'region' ? draft.region.box : draft.rows[0]!.row.box;
  /** The next step of a calculation, in a line of its own that opens with "=". */
  const goesOn = (last: Draft, next: Draft) => {
    const pieces = next.kind === 'region' ? next.region.pieces : next.rows[0]!.row.segments.flatMap(piecesOf);
    const first = pieces.reduce((left, piece) => piece.box[0] < left.box[0] ? piece : left, pieces[0]!);
    const [above, below] = [boxOfDraft(last), boxOfDraft(next)];
    return last.kind === 'region' && last.region.kind === 'equation' && /^[=≈≡≤≥<>]/.test(first?.text ?? '') &&
      below[1] - above[3] < bodySize && below[1] > above[1] && overlap(above[0], above[2], below[0], below[2]) > 0;
  };
  for (const draft of drafts) {
    const last = joined.at(-1);
    const isFormula = [last, draft].some((own) => own?.kind === 'region' ? own.region.kind === 'equation'
      : own?.rows.length === 1 && /=.*√/.test(own.rows[0]!.row.text));
    if (!last || !isFormula || !(isWithin(last, draft) || isWithin(draft, last)
      || (isPart(last) && isPart(draft) && (isTouching(boxOfDraft(last), boxOfDraft(draft)) || goesOn(last, draft))))) {
      joined.push(draft);
      continue;
    }
    const [a, b] = [last, draft].map((own): Region => own.kind === 'region' ? own.region
      : { kind: 'equation', box: own.rows[0]!.row.box, pieces: own.rows[0]!.row.segments.flatMap(piecesOf) }) as [Region, Region];
    joined[joined.length - 1] = { kind: 'region', region: joinRegions(a, b), pageIndex: draft.pageIndex };
  }
  return joined;
}

/** Splits one column into headings, paragraphs, list items, captions and regions. */
export function readBlocks(column: Column, edges: ColumnEdges, documentPitch: number, bodySize: number): Draft[] {
  const { items, pageIndex, pitches, marks, pictures, cell } = column;
  const rows = items.flatMap((item) => 'row' in item ? [item.row] : []);
  const { left, right } = edges;
  const pitchRatio = pitches.length >= 3 ? median(pitches) : documentPitch;
  const drafts: Draft[] = [];
  let open = null as TextDraft | null;
  let listTextStart: number | null = null;
  let previous: Row | undefined;
  let resumes = true;

  // Beside a picture, lines begin and end where its shape allows.
  const besidePicture = (row: Row, side: -1 | 1) => pictures.filter((picture) =>
    middleOf(row.box) > picture[1] - row.size && middleOf(row.box) < picture[3] + row.size && (side > 0
      ? picture[0] > row.box[0] + row.size && picture[0] < right + row.size
      : picture[2] < row.box[2] - row.size && picture[2] > left - row.size));
  const entries = findHanging(rows.filter((row) => besidePicture(row, -1).length === 0), right);

  const rowAt = (index: number) => {
    const item = items[index];
    return item && 'row' in item ? item.row : undefined;
  };

  const indentedBlock = (index: number) => {
    const start = rowAt(index)!.box[0];
    const belongs = (at: number) => {
      const row = rowAt(at);
      return row !== undefined && Math.abs(row.box[0] - start) < row.size * 0.3;
    };
    let from = index;
    let to = index;
    while (belongs(from - 1)) from -= 1;
    while (belongs(to + 1)) to += 1;
    let edge = 0;
    for (let at = from; at <= to; at += 1) edge = Math.max(edge, rowAt(at)!.box[2]);
    return { rows: to - from + 1, right: edge };
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if ('region' in item) {
      drafts.push({ kind: 'region', region: item.region, pageIndex });
      open = null;
      previous = undefined;
      resumes = true;
      continue;
    }
    if ('caption' in item) {
      drafts.push({
        kind: 'text', type: 'caption', pageIndex, rows: item.caption.map((row) => ({ row, pageIndex })), size: item.caption[0]!.size,
        resumes: false, startsNew: false, full: false, nearlyFull: false, isolated: true, cell,
      });
      continue;
    }
    const { row } = item;
    // Large type is set tighter than body text.
    const pitch = Math.min(row.size * pitchRatio, bodySize * pitchRatio + Math.max(0, row.size - bodySize) * 1.2);
    if (isEquation(row, previous, rowAt(index + 1), left, pitch)) {
      const region: Region = { kind: 'equation', box: row.box, pieces: row.segments.flatMap(piecesOf) };
      const absorb = (part: Row) => {
        region.box = unionAll([region.box, part.box]);
        region.pieces.push(...part.segments.flatMap(piecesOf));
      };
      const last: TextDraft | null = open;
      while (last && last.rows.length > 0 && belongsToEquation(last.rows.at(-1)!.row, region.box, row.size)) {
        absorb(last.rows.pop()!.row);
      }
      if (last && last.rows.length === 0) drafts.splice(drafts.indexOf(last), 1);
      for (let next = rowAt(index + 1); next; next = rowAt(index + 1)) {
        const after = rowAt(index + 2);
        if (!belongsToEquation(next, region.box, row.size) && !isEquation(next, undefined, after, left, pitch)) break;
        if (middleOf(next.box) - region.box[3] > pitch * 1.5) break;
        absorb(next);
        index += 1;
      }
      drafts.push({ kind: 'region', region, pageIndex });
      open = null;
      previous = undefined;
      resumes = true;
      continue;
    }

    const step = previous ? middleOf(row.box) - middleOf(previous.box) : Infinity;
    const indent = row.box[0] - left;
    const finished = previous !== undefined && !isRecognized(row) && endsSentence(previous.text);
    const spaced = step > pitch * (finished ? 1.25 : 1.35);
    const restyled = previous !== undefined &&
      (!sameSize(previous.size, row.size, sizeTolerance(row)) || previous.bold !== row.bold);
    const previousIndent = previous ? previous.box[0] - left : 0;
    // Quotations and verse are indented on every line and have a right edge of their own.
    const inBlock = indent > row.size * 0.7 && Math.abs(previousIndent - indent) < row.size * 0.3;
    const block = inBlock ? indentedBlock(index) : null;
    const edge = Math.min(block ? block.right : right, ...previous ? besidePicture(previous, 1).map((picture) => picture[0]) : []);
    // Widths of words are estimates, so a sentence that visibly goes on needs more room to be broken.
    const goesOn = previous !== undefined && !endsSentence(previous.text) && (/^[\p{Ll}\d]/u.test(row.text) || previous.text.endsWith(','));
    const isBroken = goesOn && /\p{L}[-\u2010\u00AD]$/u.test(previous!.text);
    const endedShort = previous !== undefined &&
      previous.box[2] + row.size * 0.25 + firstWordWidth(row) < edge - row.size * (goesOn ? 2 : 0.5);
    const afterList: boolean = open?.type === 'listItem';
    const marked = marks.some((mark) =>
      centerInside(mark, [row.box[0] - row.size * 2.5, row.box[1], row.box[0], row.box[3]]));
    const ticked = startsWithMark(row.segments[0]!) &&
      (!previous || spaced || endedShort || afterList || endsSentence(previous.text) || isOptions(row));
    const hanging: boolean = listTextStart !== null && Math.abs(row.box[0] - listTextStart) < row.size * 0.8;
    // A date can stand at the beginning of a further line: "on the / 21. May".
    const goesOnHanging: boolean = hanging && goesOn && /^\d/.test(row.text);
    const isList: boolean = ticked || marked || bullet.test(row.text) && !(dash.test(row.text) && /["“”]/.test(row.text)) ||
      (enumerator.test(row.text) && !isInitial(row, rows) && (!previous || spaced || endedShort || (!goesOnHanging && (afterList || indent > row.size * 0.8))));
    const isQuotation = block !== null && block.rows >= 3 && block.right < right - row.size * 0.8 && !/^["“‘]/.test(row.text);
    const isMoved = previous !== undefined && !endsSentence(previous.text) && [previous, row].some((other) => besidePicture(other, -1).length > 0);
    const newIndent = indent > row.size * 0.7 && !hanging && !isMoved && (
      previousIndent < indent - row.size * 0.5 || (previous !== undefined && (endedShort || (endsSentence(previous.text) && !isQuotation)))
    );
    // Titles are centred or ragged, so their line ends say nothing about paragraphs.
    const isLater = (other: Row | undefined) => entries !== null && other !== undefined && Math.abs(other.box[0] - entries.further) < other.size * 0.4;
    const isEntry = row.segments[0]!.opensEntry === true || entries !== null && Math.abs(row.box[0] - entries.entry) < row.size * 0.4 && (entries.onlyEntries || isLater(previous) || isLater(rowAt(index + 1)));
    const continuesTitle = previous !== undefined && !spaced && !restyled &&
      isDisplaySize(row, row.size, bodySize);
    const opensCaption = isCaption(row, bodySize) && (!previous || spaced || endedShort || restyled);

    const afterEntry = previous !== undefined && leadsToPage.test(previous.text);
    if (!open || spaced || afterEntry || restyled || isList || opensCaption || (previous && isOptions(previous)) || isEntry || (!continuesTitle && !isLater(row) && !isBroken && (newIndent || endedShort))) {
      open = {
        kind: 'text', type: isList ? 'listItem' : opensCaption ? 'caption' : 'paragraph', pageIndex,
        rows: [], size: row.size, resumes: resumes && !cell, startsNew: isEntry || (indent > row.size * 0.7 && !isList),
        full: false, nearlyFull: false, isolated: !previous || spaced, cell,
      };
      drafts.push(open);
      resumes = false;
      const marker: number = isList && !marked && !ticked ? row.text.indexOf(' ') + 1 : 0;
      const textSegment = row.segments[1];
      listTextStart = !isList ? hangingStart(row) : textSegment && segmentText(row.segments[0]!).length <= marker
        ? textSegment.box[0]
        : ticked ? row.segments[0]!.pieces[0]!.box[0] : row.box[0] + widthOf(row.box) * marker / row.text.length;
    }
    open.rows.push({ row, pageIndex });
    const isEnd = edges.unknown === true || leadsToPage.test(row.text);
    open.full = !isEnd && row.box[2] >= right - row.size * 2;
    open.nearlyFull = !isEnd && row.box[2] >= right - Math.max(row.size * 2, (right - left) * 0.25);
    previous = row;
  }
  return joinFormulaParts(drafts, bodySize);
}
