import type { NormBox, PageCoverage } from './model.ts';
import { heightOf, median, middleOf, widthOf } from './geometry.ts';
import type { Box, Frame } from './geometry.ts';
import { segmentText, toRows } from './layout.ts';
import type { Piece, Row, Segment } from './layout.ts';
import { endsSentence } from './text.ts';

export type ExcludedReason = PageCoverage['excluded'][number]['reason'];
type PageSegments = { pageIndex: number; frame: Frame; segments: Segment[] };
type Zone = 'top' | 'bottom';
type Candidate = {
  page: number;
  segment: Segment;
  zone: Zone;
  /** Distance to the next line towards the middle of the page, in sizes of the smaller type. */
  clearance: number;
  /** Its place among the outermost lines, which can be further lines of one header. */
  line: number;
  lines: readonly { segments: readonly Segment[]; clearance: number }[];
  /** The same distance as usual between this page's lines. */
  usualClearance: number;
  y: number;
  text: string;
  keys: string[];
  onlyNumber: boolean;
  /** How far its number is ahead of the page's place in the file. */
  offset?: number;
};

const roman = /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;

function romanValue(text: string) {
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  const digits = [...text.toLowerCase()].map((letter) => values[letter] ?? 0);
  return digits.reduce((total, digit, index) => total + (digit < (digits[index + 1] ?? 0) ? -digit : digit), 0);
}

/** The number of a page, or 'unread' when a font hides some of its digits. */
function numberValue(token: string) {
  if (/^[\d\uFFFD]{1,5}$/.test(token) && token.includes('\uFFFD')) return 'unread';
  if (/^\d{1,5}$/.test(token)) return { value: Number(token), style: 'n' };
  if (token && roman.test(token)) return { value: romanValue(token), style: 'r' };
  return null;
}

/**
 * The text itself, and the text with its number replaced by the number's distance from the
 * page index. A page number therefore belongs to a group only while it rises with the pages.
 */
function runningKeys(text: string, pageIndex: number) {
  const words = text.toLowerCase().replace(/[-–—|·•[\]()]/g, ' ').trim().split(/\s+/).filter(Boolean);
  // The last word of "Page 3 of 12" is a number too, but the one that counts is in the middle.
  const of = /^(?:\p{L}{1,6}\.? )?(\d+) ?(?:of|\/|von|de|sur|di|van|av|z) ?\d+$/u.exec(words.join(' '));
  if (of) return { keys: [`of|n${Number(of[1]) - pageIndex}`], onlyNumber: true, offset: Number(of[1]) - pageIndex };
  // "4-7" is the seventh page of chapter four.
  const inChapter = /^(\d{1,2}|[a-z])[-–](\d{1,3})$/i.exec(text.trim());
  if (inChapter) return { keys: [`${inChapter[1]!}-|n${Number(inChapter[2]) - pageIndex}`], onlyNumber: true };
  for (const at of [0, words.length - 1]) {
    const number = numberValue(words[at] ?? '');
    if (!number) continue;
    const rest = words.filter((_, index) => index !== at);
    const onlyNumber = rest.length === 0 || (rest.length === 1 && /^(?:page|p\.?|seite|s\.|página|pág\.?|pagina)$/.test(rest[0]!));
    // Several words around a number are a header even where the number cannot be read or counts otherwise.
    const around = rest.length >= 2 && rest.join('').length >= 8 ? [`${rest.join(' ')}|?`] : [];
    if (number === 'unread') return { keys: onlyNumber ? ['unread'] : around, onlyNumber };
    const offset = number.value - pageIndex;
    const counted = `${rest.join(' ')}|${number.style}${offset}`;
    return { keys: onlyNumber ? [counted] : [counted, words.join(' '), ...around], onlyNumber, offset };
  }
  return { keys: words.length > 0 ? [words.join(' ')] : [], onlyNumber: false };
}

function findCandidates(page: PageSegments, position: number): Candidate[] {
  const { frame, segments, pageIndex } = page;
  // Large margins move the header and the footer towards the middle.
  const [first, last] = [Math.min(...segments.map(({ box }) => middleOf(box))), Math.max(...segments.map(({ box }) => middleOf(box)))];
  const isEdge = (box: Box, zone: Zone) => zone === 'top'
    ? middleOf(box) < Math.max(frame.height * 0.16, first + frame.height * 0.05)
    : middleOf(box) > Math.min(frame.height * 0.84, last - frame.height * 0.05);
  const rows = toRows(segments.filter(({ box }) => isEdge(box, 'top') || isEdge(box, 'bottom')));
  const candidates: Candidate[] = [];
  const lines = toRows(segments);
  const usualClearance = median(lines.slice(1).map((line, index) => (middleOf(line.box) - middleOf(lines[index]!.box)) / line.size));
  const consider = (zone: Zone) => {
    const inZone = rows.filter(({ box }) => isEdge(box, zone));
    if (zone === 'bottom') inZone.reverse();
    const outer = inZone.slice(0, 3).map((row) => {
      const inner = lines[lines.findIndex(({ segments: own }) => own.includes(row.segments[0]!)) + (zone === 'top' ? 1 : -1)];
      return { segments: row.segments, clearance: inner ? Math.abs(middleOf(inner.box) - middleOf(row.box)) / Math.min(row.size, inner.size) : Infinity };
    });
    for (const [line, { segments: own, clearance }] of outer.entries()) {
      for (const segment of own) {
        const text = segmentText(segment);
        candidates.push({
          page: position, segment, zone, clearance, line, lines: outer, usualClearance, text,
          y: middleOf(segment.box) / frame.height, ...runningKeys(text, pageIndex),
        });
      }
    }
  };
  consider('top');
  consider('bottom');
  return candidates;
}

const isRecognized = (segment: Segment) => segment.pieces[0]!.run.origin === 'ocr';

/** Small or slanted type and capitals set a header apart from the text below it. */
function looksApart({ segment, text }: Candidate, bodySize: number) {
  if (segment.size <= bodySize * 0.93) return true;
  const letters = text.replace(/[^\p{L}]/gu, '');
  return segment.pieces.every(({ run }) => run.italic) || (letters.length >= 3 && letters === letters.toUpperCase() && letters !== letters.toLowerCase());
}

/** Headings, and lines that begin or end inside a sentence, are text wherever they stand. */
function mayBeText(candidate: Candidate, bodySize: number) {
  const { segment, text, onlyNumber, clearance, usualClearance } = candidate;
  if (segment.size > bodySize * (isRecognized(segment) ? 1.3 : 1.15)) return true;
  if (onlyNumber) return false;
  if (looksApart(candidate, bodySize)) return false;
  return segment.pieces.every(({ run }) => run.bold) || endsSentence(text) || /^\p{Ll}/u.test(text) ||
    clearance < Math.max(1.6, usualClearance * 1.3);
}

/**
 * Whether the text of a page goes on from the page before. A line that heads each page of
 * running text is a header. A line that heads pages with a text of their own is a title.
 */
function continuesText(page: readonly Row[], before: readonly Row[] | undefined, headers: ReadonlySet<Segment>) {
  const first = page.find(({ segments, text }) => !segments.some((segment) => headers.has(segment)) && text.length > 12);
  if (!first) return false;
  const last = before?.filter(({ text }) => text.length > 25 || endsSentence(text)).at(-1);
  const margin = Math.max(0, ...before?.map(({ box }) => box[2]) ?? []);
  // Only a line that runs to the margin shows that its sentence goes on. A line of verse does not.
  const isFull = (row: Row) => row.box[2] > margin - row.size * 3 && row.text.length > 40;
  return /^\p{Ll}/u.test(first.text) || (last !== undefined && isFull(last) && !endsSentence(last.text));
}

/** Repeated headers, footers and page numbers across the document. Anything doubtful stays in the text. */
export function findRunningContent(pages: readonly PageSegments[], bodySize: number) {
  const reasons = new Map<Segment, ExcludedReason>();
  const pagesWithText = pages.filter(({ segments }) => segments.length > 0).length;
  const enough = pagesWithText <= 5 ? 2 : 3;
  const rowsOf = pages.map(({ segments }) => toRows(segments));
  const candidates = pages.flatMap(findCandidates);
  const doubtful = new Set(candidates.filter((candidate) => mayBeText(candidate, bodySize)));
  const groups = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    for (const own of candidate.keys) {
      const key = `${candidate.zone}|${own}`;
      groups.set(key, [...groups.get(key) ?? [], candidate]);
    }
  }

  const slots: { zone: Zone; y: number; size: number }[] = [];
  const numberSlots: typeof slots = [];
  const offsets = new Set<number>();
  // The same words in the same place of many pages are no text of their own, however they are printed.
  // How large recognized words are is an estimate, so fewer pages have to do.
  const isFrequent = (group: readonly Candidate[]) => new Set(group.map(({ page }) => page)).size >= (isRecognized(group[0]!.segment) ? 3 : 5);
  const repeated = new Set([...groups].flatMap(([key, group]) => isFrequent(group) && !/\|.*\|/.test(key) ? group.map(({ segment }) => segment) : []));
  const numbered = new Set(candidates.flatMap(({ segment, offset }) => offset === undefined ? [] : [segment]));
  for (const [key, all] of groups) {
    const frequent = isFrequent(all);
    const group = frequent ? all : all.filter((candidate) => !doubtful.has(candidate));
    if (group.length === 0) continue;
    const y = median(group.map((candidate) => candidate.y));
    const size = median(group.map(({ segment }) => segment.size));
    // Pages of a scan lie a little higher or lower.
    const reach = isRecognized(group[0]!.segment) ? 0.03 : 0.015;
    const steady = group.filter((candidate) =>
      Math.abs(candidate.y - y) < reach && Math.abs(candidate.segment.size - size) < size * 0.25);
    const { onlyNumber, zone } = group[0]!;
    const count = new Set(steady.map(({ page }) => page)).size;
    const isHeader = (line: Candidate['lines'][number] | undefined) => line?.segments.every((segment) => repeated.has(segment) || numbered.has(segment)) === true;
    // A line that returns in the same place this often needs no white space to be known as a header.
    const needsSpaceBelow = count < 10;
    const isolated = steady.filter(({ line, lines }) => {
      let last = line;
      while (lines[last]!.clearance < 1.6 && isHeader(lines[last + 1])) last += 1;
      return (!needsSpaceBelow || lines[last]!.clearance >= 1.6) && lines.slice(0, line).every(isHeader);
    });
    if (count < enough || isolated.length < steady.length * 0.8) continue;
    const isCounted = /\|(?:[nr]-?\d+|\?)$/.test(key);
    const apart = steady.filter((candidate) => looksApart(candidate, bodySize)).length >= steady.length * 0.8;
    // "Question 4" counts just as a page number does.
    const isLong = key.endsWith('|?');
    if (!onlyNumber && isCounted && !apart && !(count >= 5 && (isLong || zone === 'bottom'))) continue;
    const small = size <= bodySize * 0.93;
    // Numbers that head a poem or a lesson rise with the pages just as page numbers do.
    // At the right edge, or in one line with a header, they head nothing.
    const isAside = onlyNumber && steady.filter(({ page, segment, lines, line }) => segment.box[0] > pages[page]!.frame.width * 0.75 ||
      lines[line]!.segments.some((other) => repeated.has(other))).length >= steady.length * 0.8;
    if (zone === 'top' && !isAside && !(isLong && count >= 5) && (!small || (isCounted && !onlyNumber))) {
      const flowing = steady.filter(({ page, segment }) => continuesText(rowsOf[page]!, rowsOf[page - 1], new Set([segment, ...repeated]))).length;
      if (flowing < Math.max(1, steady.length * (isCounted ? 0.3 : 0.2))) continue;
    }
    for (const { segment, offset } of steady) {
      if (offset !== undefined) offsets.add(offset);
      reasons.set(segment, onlyNumber ? 'page-number' : zone === 'top' ? 'running-header' : 'running-footer');
    }
    if (count >= 3) (onlyNumber ? numberSlots : slots).push({ zone, y, size });
  }

  // A chapter shorter than three pages prints its header only once or twice, in the same place.
  for (const candidate of candidates) {
    const { segment, zone, y, clearance, onlyNumber, offset, line, lines, text } = candidate;
    if (reasons.has(segment)) continue;
    const standsAlone = line === 0 && lines[0]!.segments.length === 1 && clearance >= 1.6;
    // Recognition reads some page numbers as letters, and fonts hide some digits.
    const isMisread = (isRecognized(segment) ? text.length <= 3 : onlyNumber && offset === undefined) && numberSlots.some((slot) => slot.zone === zone && Math.abs(slot.y - y) < 0.02);
    if (standsAlone && (isMisread || (onlyNumber && offset !== undefined && offsets.has(offset)))) reasons.set(segment, 'page-number');
    if (onlyNumber || clearance < 1.8) continue;
    if (widthOf(segment.box) > heightOf(segment.box) * 40) continue;
    const recognized = isRecognized(segment);
    // The number of the page itself beside a title leaves no doubt.
    const isNumbered = offset !== undefined && offsets.has(offset);
    if (!isNumbered && (doubtful.has(candidate) || segment.size > bodySize * 1.05 || (!recognized && !looksApart(candidate, bodySize)))) continue;
    const inSlot = slots.some((slot) => slot.zone === zone && Math.abs(slot.y - y) < (recognized ? 0.008 : 0.004) &&
      Math.abs(slot.size - segment.size) < slot.size * (recognized ? 0.2 : 0.03));
    if (inSlot) reasons.set(segment, zone === 'top' ? 'running-header' : 'running-footer');
  }

  // Whatever repeats, a page never loses its last line.
  for (const { segments } of pages) {
    if (segments.every((segment) => reasons.has(segment))) for (const segment of segments) reasons.delete(segment);
  }
  return reasons;
}

/**
 * Stamps along the edge, and the letters or line numbers that some printers set beside the text,
 * when they return at the same place of many pages. They would interrupt the lines they stand at.
 */
export function findMarginMarks(pages: readonly { frame: Frame; pieces: readonly Piece[]; sideways: readonly Piece[] }[]) {
  type Mark = { page: number; x: number; y: number; piece: Piece };
  const known = new Map<string, Mark[]>();
  for (const [page, { frame, pieces, sideways }] of pages.entries()) {
    const isShort = ({ text }: Piece) => text.trim().length <= 4;
    const words = pieces.filter((piece) => !isShort(piece));
    const [left, right] = [Math.min(...words.map(({ box }) => box[0])), Math.max(...words.map(({ box }) => box[2]))];
    for (const piece of [...pieces.filter((own) => isShort(own) && (own.box[2] < left || own.box[0] > right)), ...sideways]) {
      const { box, text } = piece;
      const mark = { page, x: (box[0] + box[2]) / 2 / frame.width, y: middleOf(box) / frame.height, piece };
      known.set(text, [...known.get(text) ?? [], mark]);
    }
  }
  return new Set([...known.values()].flatMap((marks) => marks.filter((mark) =>
    new Set(marks.filter(({ x, y }) => Math.abs(x - mark.x) < 0.01 && Math.abs(y - mark.y) < 0.01).map(({ page }) => page)).size >= 5)
    .map(({ piece }) => piece)));
}

/**
 * Unread spots of a scan that return at one height of the margin on several pages. They are
 * page numbers or ornaments that OCR did not read, or holes of the binding, not pictures.
 */
export function findRepeatedInk(pages: readonly { frame: Frame; unreadInk: readonly NormBox[] }[]) {
  const spots = pages.flatMap(({ frame, unreadInk }, page) => unreadInk.flatMap((ink) => {
    const box = frame.toFrame(ink);
    const [x, y] = [(box[0] + box[2]) / 2 / frame.width, middleOf(box) / frame.height];
    const small = heightOf(box) < frame.height * 0.045 && widthOf(box) < frame.width * 0.15;
    return small && (y < 0.12 || y > 0.88 || x < 0.08 || x > 0.92) ? [{ page, y, ink }] : [];
  }));
  return new Set(spots.filter((spot) =>
    new Set(spots.filter(({ y }) => Math.abs(y - spot.y) < 0.012).map(({ page }) => page)).size >= 3).map(({ ink }) => ink));
}
