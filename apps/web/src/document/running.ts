import type { PageCoverage } from './model.ts';
import { heightOf, median, middleOf, widthOf } from './geometry.ts';
import type { Frame } from './geometry.ts';
import { toRows } from './layout.ts';
import { segmentText } from './layout.ts';
import type { Segment } from './layout.ts';

export type ExcludedReason = PageCoverage['excluded'][number]['reason'];
type PageSegments = { pageIndex: number; frame: Frame; segments: Segment[] };
type Zone = 'top' | 'bottom';
type Candidate = {
  page: number;
  segment: Segment;
  zone: Zone;
  /** Distance to the next line towards the middle of the page, in line sizes. */
  clearance: number;
  y: number;
  key: string;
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
 * Text with its page number replaced by the number's distance from the page index.
 * "Chapter 1" and "Chapter 2" therefore stay different unless they count pages.
 */
function runningKey(text: string, pageIndex: number) {
  const words = text.toLowerCase().replace(/[-–—|·•[\]()]/g, ' ').trim().split(/\s+/).filter(Boolean);
  for (const at of [0, words.length - 1]) {
    const number = numberValue(words[at] ?? '');
    if (!number) continue;
    const rest = words.filter((_, index) => index !== at);
    return {
      key: `${rest.join(' ')}|${number.style}${number.value - pageIndex}`,
      onlyNumber: rest.length === 0 || (rest.length === 1 && /^(?:page|p\.?)$/.test(rest[0]!)),
    };
  }
  // "Page 3 of 12" keeps its number in the middle.
  const of = /^page (\d+) of \d+$/.exec(words.join(' '));
  if (of) return { key: `page of|n${Number(of[1]) - pageIndex}`, onlyNumber: true };
  return { key: words.join(' '), onlyNumber: false };
}

function findCandidates(page: PageSegments, position: number): Candidate[] {
  const { frame, segments, pageIndex } = page;
  const edge = segments.filter(({ box }) =>
    middleOf(box) < frame.height * 0.2 || middleOf(box) > frame.height * 0.8);
  const rows = toRows(edge);
  const candidates: Candidate[] = [];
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
        candidates.push({ page: position, segment, zone, clearance, y: middleOf(segment.box) / frame.height, ...runningKey(text, pageIndex) });
      }
    }
  };
  consider('top');
  consider('bottom');
  return candidates;
}

/** Repeated headers, footers and page numbers across the document. Anything doubtful stays in the text. */
export function findRunningContent(pages: readonly PageSegments[], bodySize: number) {
  const reasons = new Map<Segment, ExcludedReason>();
  const pagesWithText = pages.filter(({ segments }) => segments.length > 0).length;
  const enough = pagesWithText <= 5 ? 2 : 3;
  const candidates = pages.flatMap(findCandidates);
  const groups = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    if (!candidate.key) continue;
    const key = `${candidate.zone}|${candidate.key}`;
    groups.set(key, [...groups.get(key) ?? [], candidate]);
  }

  const slots: { zone: Zone; y: number; size: number }[] = [];
  for (const group of groups.values()) {
    const y = median(group.map((candidate) => candidate.y));
    const size = median(group.map(({ segment }) => segment.size));
    const steady = group.filter((candidate) =>
      Math.abs(candidate.y - y) < 0.015 && Math.abs(candidate.segment.size - size) < size * 0.25);
    const { onlyNumber, zone } = group[0]!;
    const count = new Set(steady.map(({ page }) => page)).size;
    const isolated = steady.filter(({ clearance }) => clearance >= 1.6);
    const accepted = count >= (onlyNumber ? 2 : enough) && isolated.length >= steady.length * 0.8;
    if (!accepted) continue;
    for (const { segment } of steady) {
      reasons.set(segment, onlyNumber ? 'page-number' : zone === 'top' ? 'running-header' : 'running-footer');
    }
    if (!onlyNumber && count >= 3) slots.push({ zone, y, size });
  }

  // A chapter shorter than three pages prints its header only once or twice, in the same place.
  for (const { segment, zone, y, clearance, onlyNumber } of candidates) {
    if (reasons.has(segment) || onlyNumber || clearance < 1.8 || segment.size > bodySize * 1.05) continue;
    if (widthOf(segment.box) > heightOf(segment.box) * 40) continue;
    const recognized = segment.pieces[0]!.run.origin === 'ocr';
    const inSlot = slots.some((slot) => slot.zone === zone && Math.abs(slot.y - y) < (recognized ? 0.008 : 0.004) &&
      Math.abs(slot.size - segment.size) < slot.size * (recognized ? 0.2 : 0.03));
    if (inSlot) reasons.set(segment, zone === 'top' ? 'running-header' : 'running-footer');
  }
  return reasons;
}
