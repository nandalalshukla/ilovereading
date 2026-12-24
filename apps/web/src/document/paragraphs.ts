import { centerInside, heightOf, median, middleOf, overlap, unionAll, widthOf } from './geometry.ts';
import type { Box } from './geometry.ts';
import {
  isRegion, isTabular, segmentText, toRows,
} from './layout.ts';
import type { Leaf, Region, Row, Segment } from './layout.ts';
import { belongsToEquation, captionStart, findPlainTable, isEquation, isWordless } from './regions.ts';
import { endsSentence, isMonospaced } from './text.ts';

export type TextDraft = {
  kind: 'text';
  type: 'heading' | 'paragraph' | 'listItem' | 'caption';
  pageIndex: number;
  /** Source rows with their page, because a paragraph may continue on the next one. */
  rows: { row: Row; pageIndex: number }[];
  size: number;
  /** First text of its column or directly after a region, where a paragraph may resume. */
  resumes: boolean;
  indented: boolean;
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
type Item = {
  row: Row;
  /** The rest of a line after something inline. Its position says nothing about paragraphs. */
  follows?: 'text' | 'mark';
} | { region: Region };
export type Column = {
  items: Item[];
  edges: ColumnEdges;
  pitches: number[];
  pageIndex: number;
  /** Bullets that were drawn instead of typed. */
  marks: readonly Box[];
  cell: boolean;
};

const bullet = /^[•◦▪▸‣●○■□–—*·\p{Co}-]\s+\S/u;
const dash = /^[–—-]\s/;
const enumerator = /^(?:\(?(?:\d{1,3}|[a-z]|[ivx]{1,5})[.)]|\[\d{1,3}\])\s+\S/i;
const capitalLetter = /^([A-Z])\.\s+\S/;

/** "M. Rossi" begins with an initial. "B. Second point" follows an A or comes before a C. */
function isInitial(row: Row, rows: readonly Row[]) {
  const letter = capitalLetter.exec(row.text)?.[1];
  if (!letter) return false;
  const code = letter.charCodeAt(0);
  return !rows.some(({ text }) => {
    const other = capitalLetter.exec(text)?.[1];
    return other !== undefined && Math.abs(other.charCodeAt(0) - code) === 1;
  });
}

function sameSize(a: number, b: number, tolerance: number) {
  return Math.max(a, b) <= Math.min(a, b) * tolerance;
}

export const isRecognized = (row: Row) => row.segments[0]!.pieces[0]!.run.origin === 'ocr';

/** OCR line heights are estimates, so only large differences mean anything there. */
export const sizeTolerance = (row: Row) => isRecognized(row) ? 1.25 : 1.12;
export const isDisplaySize = (row: Row, size: number, bodySize: number) => size >= bodySize * (isRecognized(row) ? 1.3 : 1.15);

/** Puts a large initial back in front of its first word. Its lines then share one left edge. */
function placeDropCaps(segments: readonly Segment[], bodySize: number): Row[] {
  const isCap = (segment: Segment) => segment.size >= bodySize * 1.8 && /^["“‘]?\p{Lu}$/u.test(segmentText(segment));
  const caps = segments.filter(isCap);
  if (caps.length === 0) return toRows(segments);
  const rows = toRows(segments.filter((segment) => !caps.includes(segment)));
  const loose: Segment[] = [];
  for (const cap of caps) {
    const beside = rows.filter(({ box }) => box[3] > cap.box[1] && box[1] < cap.box[3] &&
      box[0] >= cap.box[2] - bodySize * 0.5 && box[0] < cap.box[2] + bodySize * 1.5);
    const first = beside[0];
    if (!first || beside.length < 2) {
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

/** Cuts a line at the things that stand between its words, so they keep their place in the sentence. */
function placeInline(row: Row, inline: readonly Region[]): Item[] {
  const all = row.segments.flatMap(({ pieces }) => pieces);
  const rest = all.map(({ text }) => text).join(' ');
  const isMath = inline.some(({ kind }) => kind === 'equation');
  if (isMath && isWordless(rest)) {
    // Nothing but symbols around the fraction, so the whole line is one formula.
    const pieces = [...all, ...inline.flatMap((region) => region.pieces)];
    return [{ region: { kind: 'equation', box: unionAll([row.box, ...inline.map(({ box }) => box)]), pieces } }];
  }
  const items: Item[] = [];
  let follows: 'text' | 'mark' | undefined;
  const add = (pieces: typeof all) => {
    const segments = row.segments.flatMap((segment) => {
      const own = segment.pieces.filter((piece) => pieces.includes(piece));
      return own.length > 0 ? [{ pieces: own, box: unionAll(own.map(({ box }) => box)), size: segment.size }] : [];
    });
    if (segments.length === 0) return;
    const [part] = toRows(segments);
    items.push(follows ? { row: part!, follows } : { row: part! });
  };
  let left = all;
  const middleX = (box: Box) => (box[0] + box[2]) / 2;
  for (const region of [...inline].sort((a, b) => a.box[0] - b.box[0])) {
    const before = left.filter(({ box }) => middleX(box) < middleX(region.box));
    add(before);
    items.push({ region });
    follows = before.length > 0 || follows === 'text' ? 'text' : 'mark';
    left = left.filter((piece) => !before.includes(piece));
  }
  add(left);
  return items;
}

/** The line that a small picture stands in, if any. */
function lineOf(region: Region, rows: readonly Row[]) {
  const beside = rows.filter(({ box, size }) => overlap(box[1], box[3], region.box[1], region.box[3]) >
    Math.min(heightOf(box), heightOf(region.box)) * 0.5 &&
    region.box[0] < box[2] + size * 2 && region.box[2] > box[0] - size * 3);
  if (beside.length === 0) return undefined;
  const level = middleOf(region.box);
  return beside.reduce((a, b) => Math.abs(middleOf(b.box) - level) < Math.abs(middleOf(a.box) - level) ? b : a);
}

/** Merges a leaf's segments into rows. Null when the rows look like columns nobody could separate. */
export function readColumn(leaf: Leaf, pageIndex: number, bodySize: number, marks: readonly Box[]): Column | null {
  const rows = placeDropCaps(leaf.elements.flatMap((element) => isRegion(element) ? [] : [element.segment]), bodySize);
  const regions: Region[] = leaf.elements.flatMap((element) => isRegion(element) ? [element.region] : []);
  const kept: Row[] = [];
  const codeRows = rows.filter(isMonospaced).length;
  for (let index = 0; index < rows.length; index += 1) {
    // A page set entirely in a typewriter face is prose, not a code sample.
    const code = codeRows < rows.length * 0.6 ? findCode(rows, index) : null;
    const end = code ?? findPlainTable(rows, index, bodySize);
    if (end === null) {
      kept.push(rows[index]!);
      continue;
    }
    const cells = rows.slice(index, end);
    regions.push({
      kind: code ? 'unknown' : 'table',
      box: unionAll(cells.map(({ box }) => box)),
      pieces: cells.flatMap(({ segments }) => segments.flatMap(({ pieces }) => pieces)),
    });
    index = end - 1;
  }
  const ambiguous = kept.filter(({ segments, size }) => segments.some((segment, index) => {
    const next = segments[index + 1];
    if (!next || next.box[0] - segment.box[2] < size * 2.5) return false;
    return !/^[\d.\sivxlc]+$/i.test(segmentText(next)) && segmentText(segment).length > 4;
  }));
  if (ambiguous.length >= 3 && ambiguous.length >= kept.length * 0.25 && !kept.every((row) => row.segments.length === 1)) {
    if (!isTabular(ambiguous) || ambiguous.length < kept.length) return null;
    regions.push({ kind: 'table', box: unionAll(kept.map(({ box }) => box)), pieces: kept.flatMap(({ segments }) => segments.flatMap(({ pieces }) => pieces)) });
    kept.length = 0;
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

  // Small pictures in a line of text, whether or not they were found as marks.
  const inline = new Map<Row, Region[]>();
  const blocks: Region[] = [];
  for (const region of regions) {
    const line = region.inline || heightOf(region.box) < bodySize * 1.8 && region.pieces.length === 0 ? lineOf(region, kept) : undefined;
    if (line) inline.set(line, [...inline.get(line) ?? [], region]);
    else blocks.push(region);
  }

  const items: Item[] = [...kept.map((row): Item => ({ row })), ...blocks.map((region): Item => ({ region }))]
    .sort((a, b) => middleOf('row' in a ? a.row.box : a.region.box) - middleOf('row' in b ? b.row.box : b.region.box))
    .flatMap((item) => {
      const within = 'row' in item ? inline.get(item.row) : undefined;
      return 'row' in item && within ? placeInline(item.row, within) : [item];
    });

  const lefts = new Map<number, number>();
  for (const { box } of kept) lefts.set(Math.round(box[0] / 3), (lefts.get(Math.round(box[0] / 3)) ?? 0) + 1);
  const common = [...lefts].filter(([, count]) => count >= kept.length * 0.25).map(([bin]) => bin);
  const bin = Math.min(...common);
  const left = common.length > 0
    ? Math.min(...kept.filter(({ box }) => Math.abs(Math.round(box[0] / 3) - bin) <= 1).map(({ box }) => box[0]))
    : Math.min(...kept.map(({ box }) => box[0]));
  const textRight = Math.max(...kept.map(({ box }) => box[2]));
  const reaching = kept.filter(({ box, size }) => box[2] > textRight - size * 0.5).length;
  // Several lines show the margin themselves. Otherwise a figure is better evidence than one line.
  const right = reaching >= 2 || kept.length >= 4 ? textRight : Math.max(textRight, ...regions.flatMap(({ kind, box }) => kind === 'unknown' ? [] : [box[2]]));
  const pitches: number[] = [];
  for (const [index, row] of kept.entries()) {
    const next = kept[index + 1];
    if (next && sameSize(row.size, next.size, 1.05)) pitches.push((middleOf(next.box) - middleOf(row.box)) / row.size);
  }
  return { items, edges: { left, right, rows: kept.length, pageIndex }, pitches, pageIndex, marks, cell: leaf.cell === true };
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

/** Splits one column into headings, paragraphs, list items, captions and regions. */
export function readBlocks(column: Column, edges: ColumnEdges, documentPitch: number, bodySize: number): Draft[] {
  const { items, pageIndex, pitches, marks, cell } = column;
  const rows = items.flatMap((item) => 'row' in item ? [item.row] : []);
  const { left, right } = edges;
  const pitchRatio = pitches.length >= 3 ? median(pitches) : documentPitch;
  const drafts: Draft[] = [];
  let open = null as TextDraft | null;
  let listTextStart: number | null = null;
  let previous: Row | undefined;
  let resumes = true;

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
    const { row, follows } = item;
    // Large type is set tighter than body text.
    const pitch = Math.min(row.size * pitchRatio, bodySize * pitchRatio + Math.max(0, row.size - bodySize) * 1.2);
    if (!follows && isEquation(row, previous, rowAt(index + 1), left, pitch)) {
      const region: Region = { kind: 'equation', box: row.box, pieces: row.segments.flatMap(({ pieces }) => pieces) };
      const absorb = (part: Row) => {
        region.box = unionAll([region.box, part.box]);
        region.pieces.push(...part.segments.flatMap(({ pieces }) => pieces));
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
    const edge = block ? block.right : right;
    const endedShort = previous !== undefined &&
      previous.box[2] + row.size * 0.25 + firstWordWidth(row) < edge - row.size * 0.5;
    const afterList: boolean = open?.type === 'listItem';
    const marked = marks.some((mark) =>
      centerInside(mark, [row.box[0] - row.size * 2.5, row.box[1], row.box[0], row.box[3]]));
    const isList: boolean = follows === 'mark' || marked || bullet.test(row.text) && !(dash.test(row.text) && /["“”]/.test(row.text)) ||
      (enumerator.test(row.text) && follows !== 'text' && !isInitial(row, rows) && (!previous || spaced || endedShort || afterList || indent > row.size * 0.8));
    const hanging = afterList && listTextStart !== null && Math.abs(row.box[0] - listTextStart) < row.size * 0.8;
    const isQuotation = block !== null && block.rows >= 3 && block.right < right - row.size * 0.8 && !/^["“‘]/.test(row.text);
    const newIndent = indent > row.size * 0.7 && !hanging && (
      previousIndent < indent - row.size * 0.5 || (previous !== undefined && (endedShort || (endsSentence(previous.text) && !isQuotation)))
    );
    // Titles are centred or ragged, so their line ends say nothing about paragraphs.
    const continuesTitle = previous !== undefined && !spaced && !restyled &&
      isDisplaySize(row, row.size, bodySize);
    const isCaption = !follows && captionStart.test(row.text) && (!previous || spaced || endedShort || restyled);

    if (!open || spaced || restyled || isList || isCaption || (!continuesTitle && (newIndent || endedShort))) {
      open = {
        kind: 'text', type: isList ? 'listItem' : isCaption ? 'caption' : 'paragraph', pageIndex,
        rows: [], size: row.size, resumes: resumes && !cell && !follows, indented: indent > row.size * 0.7 && !isList && !follows,
        full: false, nearlyFull: false, isolated: !follows && (!previous || spaced), cell,
      };
      drafts.push(open);
      resumes = false;
      const marker = isList && !marked && !follows ? row.text.indexOf(' ') + 1 : 0;
      const textSegment = row.segments[1];
      listTextStart = !isList ? null : textSegment && segmentText(row.segments[0]!).length <= marker
        ? textSegment.box[0]
        : row.box[0] + widthOf(row.box) * marker / row.text.length;
    }
    open.rows.push({ row, pageIndex });
    open.full = !edges.unknown && row.box[2] >= right - row.size * 2;
    open.nearlyFull = !edges.unknown && row.box[2] >= right - Math.max(row.size * 2, (right - left) * 0.25);
    previous = row;
  }
  return drafts;
}
