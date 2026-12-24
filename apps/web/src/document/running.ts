import type { NormBox, PageCoverage } from './model.ts';
import { heightOf, median, middleOf, widthOf } from './geometry.ts';
import type { Frame } from './geometry.ts';
import { segmentText, toRows } from './layout.ts';
import type { Row, Segment } from './layout.ts';
import { endsSentence } from './text.ts';

export type ExcludedReason = PageCoverage['excluded'][number]['reason'];
type PageSegments = { pageIndex: number; frame: Frame; segments: Segment[] };
type Zone = 'top' | 'bottom';
type Candidate = {
  page: number;
  segment: Segment;
  zone: Zone;
  /** Distance to the next line towards the middle of the page, in line sizes. */
  clearance: number;
  /** The same distance as usual between this page's lines. */
  usualClearance: number;
  y: number;
  text: string;
  keys: string[];
  onlyNumber: boolean;
};

const roman = /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;

function romanValue(text: string) {
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  const digits = [...text.toLowerCase()].map((letter) => values[letter] ?? 0);
  return digits.reduce((total, digit, index) => total + (digit < (digits[index + 1] ?? 0) ? -digit : digit), 0);
}

function numberValue(token: string) {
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
  const of = /^(?:page )?(\d+) (?:of|\/) \d+$/.exec(words.join(' '));
  if (of) return { keys: [`of|n${Number(of[1]) - pageIndex}`], onlyNumber: true };
  for (const at of [0, words.length - 1]) {
    const number = numberValue(words[at] ?? '');
    if (!number) continue;
    const rest = words.filter((_, index) => index !== at);
    const onlyNumber = rest.length === 0 || (rest.length === 1 && /^(?:page|p\.?)$/.test(rest[0]!));
    const counted = `${rest.join(' ')}|${number.style}${number.value - pageIndex}`;
    return { keys: onlyNumber ? [counted] : [counted, words.join(' ')], onlyNumber };
  }
  return { keys: words.length > 0 ? [words.join(' ')] : [], onlyNumber: false };
}

function findCandidates(page: PageSegments, position: number): Candidate[] {
  const { frame, segments, pageIndex } = page;
  const edge = segments.filter(({ box }) =>
    middleOf(box) < frame.height * 0.2 || middleOf(box) > frame.height * 0.8);
  const rows = toRows(edge);
  const candidates: Candidate[] = [];
  const lines = toRows(segments);
  const usualClearance = median(lines.slice(1).map((line, index) => (middleOf(line.box) - middleOf(lines[index]!.box)) / line.size));
  const consider = (zone: Zone) => {
    const inZone = rows.filter(({ box }) =>
      zone === 'top' ? middleOf(box) < frame.height * 0.14 : middleOf(box) > frame.height * 0.86);
    if (zone === 'bottom') inZone.reverse();
    for (const row of inZone.slice(0, 2)) {
      const at = rows.indexOf(row);
      const inner = rows[zone === 'top' ? at + 1 : at - 1];
      const clearance = inner ? Math.abs(middleOf(inner.box) - middleOf(row.box)) / row.size : Infinity;
      for (const segment of row.segments) {
        const text = segmentText(segment);
        candidates.push({
          page: position, segment, zone, clearance, usualClearance, text,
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
function continuesText(page: readonly Row[], before: readonly Row[] | undefined, header: Segment) {
  const first = page.find(({ segments, text }) => !segments.includes(header) && text.length > 12);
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
  const candidates = pages.flatMap(findCandidates).filter((candidate) => !mayBeText(candidate, bodySize));
  const groups = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    for (const own of candidate.keys) {
      const key = `${candidate.zone}|${own}`;
      groups.set(key, [...groups.get(key) ?? [], candidate]);
    }
  }

  const slots: { zone: Zone; y: number; size: number }[] = [];
  for (const [key, group] of groups) {
    const y = median(group.map((candidate) => candidate.y));
    const size = median(group.map(({ segment }) => segment.size));
    const steady = group.filter((candidate) =>
      Math.abs(candidate.y - y) < 0.015 && Math.abs(candidate.segment.size - size) < size * 0.25);
    const { onlyNumber, zone } = group[0]!;
    const count = new Set(steady.map(({ page }) => page)).size;
    const isolated = steady.filter(({ clearance }) => clearance >= 1.6);
    if (count < enough || isolated.length < steady.length * 0.8) continue;
    const isCounted = /\|[nr]-?\d+$/.test(key);
    const apart = steady.filter((candidate) => looksApart(candidate, bodySize)).length >= steady.length * 0.8;
    // "Question 4" counts just as a page number does.
    if (!onlyNumber && isCounted && !apart) continue;
    const small = size <= bodySize * 0.93;
    // Numbers that head a poem or a lesson rise with the pages just as page numbers do.
    if (zone === 'top' && (!small || (isCounted && !onlyNumber))) {
      const flowing = steady.filter(({ page, segment }) => continuesText(rowsOf[page]!, rowsOf[page - 1], segment)).length;
      if (flowing < Math.max(1, steady.length * (isCounted ? 0.3 : 0.2))) continue;
    }
    for (const { segment } of steady) {
      reasons.set(segment, onlyNumber ? 'page-number' : zone === 'top' ? 'running-header' : 'running-footer');
    }
    if (!onlyNumber && count >= 3) slots.push({ zone, y, size });
  }

  // A chapter shorter than three pages prints its header only once or twice, in the same place.
  for (const candidate of candidates) {
    const { segment, zone, y, clearance, onlyNumber } = candidate;
    if (reasons.has(segment) || onlyNumber || clearance < 1.8 || segment.size > bodySize * 1.05) continue;
    if (widthOf(segment.box) > heightOf(segment.box) * 40) continue;
    const recognized = isRecognized(segment);
    if (!recognized && !looksApart(candidate, bodySize)) continue;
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
 * Unread spots of a scan that return at one height of the margin on several pages. They are
 * page numbers or ornaments that OCR did not read, not pictures.
 */
export function findRepeatedInk(pages: readonly { frame: Frame; unreadInk: readonly NormBox[] }[]) {
  const spots = pages.flatMap(({ frame, unreadInk }, page) => unreadInk.flatMap((ink) => {
    const box = frame.toFrame(ink);
    const y = middleOf(box) / frame.height;
    const small = heightOf(box) < frame.height * 0.03 && widthOf(box) < frame.width * 0.15;
    return small && (y < 0.12 || y > 0.88) ? [{ page, y, ink }] : [];
  }));
  return new Set(spots.filter((spot) =>
    new Set(spots.filter(({ y }) => Math.abs(y - spot.y) < 0.012).map(({ page }) => page)).size >= 3).map(({ ink }) => ink));
}
