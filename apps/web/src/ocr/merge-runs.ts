import type { TextRun } from '../document/model';
import { countReadable, isGarbled } from './text-quality';

export type DropReason =
  /** OCR read the same text again. */
  | 'duplicate-of-digital'
  /** OCR read something else in the same place and the digital layer is trusted. */
  | 'disagrees-with-digital'
  /** The digital text here is broken or contradicts the visible page, so OCR replaced it. */
  | 'replaced-by-ocr';

export type DroppedRun = { run: TextRun; reason: DropReason };

/** `contradicted` means confident OCR of the visible page disagreed with most of the layer. */
export type DigitalLayer = 'absent' | 'unchecked' | 'confirmed' | 'contradicted';

export type MergeResult = {
  /** Digital runs in their given order, then the OCR runs that add text. */
  runs: TextRun[];
  dropped: DroppedRun[];
  digitalLayer: DigitalLayer;
};

const minOverlap = 0.5;
const maxSizeRatio = 2.5;
const minSimilarity = 0.5;
const minComparedCharacters = 20;

/** Same place and similar type size. The size check keeps a page-wide watermark from matching every word. */
function occupySamePlace(a: TextRun, b: TextRun): boolean {
  const width = Math.min(a.bbox[2], b.bbox[2]) - Math.max(a.bbox[0], b.bbox[0]);
  const height = Math.min(a.bbox[3], b.bbox[3]) - Math.max(a.bbox[1], b.bbox[1]);
  if (width <= 0 || height <= 0) return false;
  const area = ({ bbox }: TextRun) => (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
  if (width * height < minOverlap * Math.min(area(a), area(b))) return false;
  const ratio = a.fontSize / b.fontSize;
  return !Number.isFinite(ratio) || ratio === 0 || (ratio <= maxSizeRatio && ratio >= 1 / maxSizeRatio);
}

/** NFKC also expands ligatures such as ﬁ, which digital layers often keep. */
function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Shared character pairs, 0–1. Linear in length and tolerant of word order. */
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const pairs = new Map<string, number>();
  for (let i = 1; i < a.length; i += 1) {
    const pair = a.slice(i - 1, i + 1);
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 1; i < b.length; i += 1) {
    const pair = b.slice(i - 1, i + 1);
    const left = pairs.get(pair) ?? 0;
    if (left > 0) {
      shared += 1;
      pairs.set(pair, left - 1);
    }
  }
  return (2 * shared) / (a.length + b.length - 2);
}

type Group = { digital: TextRun[]; ocr: TextRun[] };

/**
 * Connects digital and OCR runs drawn in the same place. A digital run may be a whole
 * line or part of a word, so groups can hold several runs from each side.
 */
function groupByPlace(digital: readonly TextRun[], ocr: readonly TextRun[]): Group[] {
  const parents = Array.from({ length: digital.length + ocr.length }, (_, index) => index);
  const find = (index: number): number => {
    let root = index;
    for (let parent = parents[root]; parent !== undefined && parent !== root; parent = parents[root]) root = parent;
    parents[index] = root;
    return root;
  };
  digital.forEach((run, i) => {
    ocr.forEach((word, j) => {
      if (occupySamePlace(run, word)) parents[find(i)] = find(digital.length + j);
    });
  });
  const groups = new Map<number, Group>();
  const groupOf = (index: number) => {
    const root = find(index);
    const group = groups.get(root) ?? { digital: [], ocr: [] };
    groups.set(root, group);
    return group;
  };
  digital.forEach((run, i) => groupOf(i).digital.push(run));
  ocr.forEach((word, j) => groupOf(digital.length + j).ocr.push(word));
  return [...groups.values()];
}

/** Mean word confidence weighted by letters and digits, or null when there are none. */
export function meanConfidence(runs: readonly TextRun[]): number | null {
  let total = 0;
  let characters = 0;
  for (const { text, confidence } of runs) {
    if (confidence === undefined) continue;
    const count = countReadable(text);
    total += confidence * count;
    characters += count;
  }
  return characters > 0 ? total / characters : null;
}

/**
 * Combines digital text with OCR of the same page. `trustedConfidence` is the mean OCR
 * confidence from which OCR may overrule digital text.
 */
export function mergeRuns(
  digital: readonly TextRun[],
  ocr: readonly TextRun[],
  trustedConfidence: number,
): MergeResult {
  // Whitespace runs carry no text to compare. They pass through untouched.
  const printed = digital.filter(({ text }) => text.trim());
  const contested = groupByPlace(printed, ocr)
    .filter((group) => group.digital.length > 0 && group.ocr.length > 0)
    .map((group) => {
      const digitalText = group.digital.map(({ text }) => text).join('');
      const a = normalize(digitalText);
      const b = normalize(group.ocr.map(({ text }) => text).join(''));
      return {
        ...group,
        garbled: isGarbled(digitalText),
        readsText: b.length > 0,
        similarity: similarity(a, b),
        weight: a && b ? Math.max(a.length, b.length) : 0,
      };
    });

  const compared = contested.reduce((sum, { weight }) => sum + weight, 0);
  const agreement = contested.reduce((sum, group) => sum + group.weight * group.similarity, 0) / compared;
  const ocrIsTrusted = (runs: readonly TextRun[]) => (meanConfidence(runs) ?? 0) >= trustedConfidence;
  let digitalLayer: DigitalLayer = 'unchecked';
  if (printed.length === 0) digitalLayer = 'absent';
  else if (compared > 0 && agreement >= minSimilarity) digitalLayer = 'confirmed';
  else if (compared >= minComparedCharacters && ocrIsTrusted(contested.flatMap((group) => group.ocr))) {
    digitalLayer = 'contradicted';
  }

  const reasons = new Map<TextRun, DropReason>();
  for (const group of contested) {
    const agrees = group.similarity >= minSimilarity && !group.garbled;
    // Broken characters are worth less than uncertain words. Readable text needs stronger evidence.
    const ocrWins = group.garbled
      ? group.readsText
      : !agrees && group.readsText && digitalLayer === 'contradicted' && ocrIsTrusted(group.ocr);
    if (ocrWins) {
      for (const run of group.digital) reasons.set(run, 'replaced-by-ocr');
    } else {
      for (const run of group.ocr) reasons.set(run, agrees ? 'duplicate-of-digital' : 'disagrees-with-digital');
    }
  }
  const all = [...digital, ...ocr];
  return {
    runs: all.filter((run) => !reasons.has(run)),
    dropped: all.flatMap((run) => {
      const reason = reasons.get(run);
      return reason ? [{ run, reason }] : [];
    }),
    digitalLayer,
  };
}
