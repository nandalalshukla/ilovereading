import type { TextRun } from './model.ts';
import { areaOf, centerInside, middleOf, overlap, overlapArea, unionAll, widthOf } from './geometry.ts';
import type { Box } from './geometry.ts';
import { piecesOf, segmentText, toSegments } from './layout.ts';
import type { Piece, Region, Row, Segment } from './layout.ts';
import type { Draft, RegionDraft, TextDraft } from './paragraphs.ts';
import { isWordLike } from './text.ts';

/** Below this, recognition has found letters in a pattern, a drawing or the print of the other side. */
export const leastConfidence = 50;

export function averageConfidence(runs: readonly TextRun[]) {
  const values = runs.flatMap(({ origin, confidence }) => origin === 'ocr' && confidence !== undefined ? [confidence] : []);
  return values.length > 0 ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

const isRecognized = ({ run }: Piece) => run.origin === 'ocr';
const boxOf = (draft: Draft) => draft.kind === 'region' ? draft.region.box : unionAll(draft.rows.map(({ row }) => row.box));
const piecesIn = (draft: Draft) => draft.kind === 'region' ? draft.region.pieces : draft.rows.flatMap(({ row }) => row.segments.flatMap(piecesOf));

/** A word with a sign in it that no word has, such as "lookeil^nd" or "w4i]S^n". */
const isDamaged = (token: string) => /[\p{L}\d][\\|{}<>~_[\]][^\s]*\p{L}|\\\p{L}|\p{Ll}\d\p{Ll}|\^/u.test(token) && !/[/@]/.test(token);

/** How many words of a recognized passage are damaged, and which share of it they are. */
function damageOf(draft: TextDraft) {
  if (!piecesIn(draft).every(isRecognized)) return { count: 0, share: 0 };
  const tokens = draft.rows.flatMap(({ row }) => row.text.split(' '));
  const count = tokens.filter(isDamaged).length;
  return { count, share: count / tokens.length };
}

/** Words that recognition made up from something else, or that lie on a drawing, are better seen than read. */
function isUnread(draft: TextDraft) {
  const pieces = piecesIn(draft);
  if ((averageConfidence(pieces.map(({ run }) => run)) ?? 100) < leastConfidence) return true;
  const { count, share } = damageOf(draft);
  return count >= 2 && share >= 0.06;
}

/** All passages that are better seen. What spoiled one reaches the next, where a single damaged word is then enough. */
function findUnread(drafts: readonly Draft[]) {
  const unread = new Set<Draft>(drafts.filter((draft) => draft.kind === 'text' && isUnread(draft)));
  const texts = drafts.filter((draft) => draft.kind === 'text');
  for (const list of [texts, [...texts].reverse()]) {
    list.forEach((draft, index) => {
      if (index > 0 && unread.has(list[index - 1]!) && damageOf(draft).share >= 0.03) unread.add(draft);
    });
  }
  return unread;
}

const asRegion = (drafts: readonly Draft[], box: Box): RegionDraft => ({
  kind: 'region', pageIndex: drafts[0]!.pageIndex, region: { kind: 'unknown', box, pieces: drafts.flatMap(piecesIn), isText: 'prose' },
});

/** Captions and remarks in smaller type belong to the drawing. */
const isBodyText = (size: number, bodySize: number) => size > bodySize * 0.87;

/** Whether a line of text goes on in the picture beside it, or the next line of its paragraph is in there. */
function isCutBy(row: Row, segments: readonly Segment[]) {
  return segments.some((segment) => {
    const { box, size } = segment;
    const text = segmentText(segment);
    // Smaller type is the caption of the drawing.
    if (!/\p{L}{2}/u.test(text) || !isBodyText(size, row.size)) return false;
    const gap = Math.max(box[0] - row.box[2], row.box[0] - box[2]);
    if (overlap(box[1], box[3], row.box[1], row.box[3]) > Math.min(size, row.size) * 0.5) return gap > -size && gap < row.size * 1.6;
    const isNext = Math.abs(middleOf(box) - middleOf(row.box)) < row.size * 1.8 && Math.abs(size - row.size) < row.size * 0.15;
    const sharesEdge = Math.abs(box[0] - row.box[0]) < row.size || Math.abs(box[2] - row.box[2]) < row.size;
    return isNext && sharesEdge && text.split(' ').filter(isWordLike).length >= 3 && /\p{Ll}{3}/u.test(text) && widthOf(box) > size * 4;
  });
}

const isDrawing = (draft: Draft): draft is RegionDraft => draft.kind === 'region' && draft.region.kind === 'figure' && !draft.region.isText &&
  draft.region.pieces.some(isRecognized);

/**
 * A drawing on a scanned page is a rectangle, and the text that runs around it can reach into it.
 * Such a passage would lose words, so all of it is shown as one picture.
 */
function joinSwallowed(drafts: readonly Draft[]): Draft[] {
  const rest = [...drafts];
  for (const drawing of drafts.filter(isDrawing)) {
    if (!rest.includes(drawing)) continue;
    const segments = toSegments(drawing.region.pieces.filter(isRecognized));
    const cut = rest.filter((draft) => draft.kind === 'text' && draft.type !== 'caption' && draft.rows.some(({ row }) => isCutBy(row, segments)));
    if (cut.length === 0) continue;
    const joined = new Set<Draft>([drawing, ...cut]);
    let box = unionAll([...joined].map(boxOf));
    for (let size = 0; size < joined.size;) {
      size = joined.size;
      for (const draft of rest) {
        const own = boxOf(draft);
        if (centerInside(own, box) || overlapArea(own, box) > areaOf(own) * 0.2) joined.add(draft);
      }
      box = unionAll([...joined].map(boxOf));
    }
    const at = rest.findIndex((draft) => joined.has(draft));
    const parts = rest.filter((draft) => joined.has(draft));
    rest.splice(0, rest.length, ...rest.slice(0, at), asRegion(parts, box), ...rest.slice(at).filter((draft) => !joined.has(draft)));
  }
  return rest;
}

/** Whether a drawing holds sentences of the text. */
function holdsSentences({ pieces }: Region, bodySize: number) {
  const words = pieces.filter((piece) => isRecognized(piece) && isBodyText(piece.size, bodySize)).flatMap(({ text }) => text.trim().split(/\s+/)).filter((token) => isWordLike(token) && /^\P{L}*\p{Ll}{2}/u.test(token));
  return words.length >= 12;
}

/**
 * Shows the passages as pictures in which recognition got words wrong, or lost some to a drawing of
 * a page that was scanned as a whole. The pictures of other pages stand apart from the text.
 */
export function showUnread(drafts: readonly Draft[], bodySize: number, isScan: boolean): { drafts: Draft[]; hasLost: boolean } {
  const unread = findUnread(drafts);
  const shown = drafts.map((draft) => unread.has(draft) ? asRegion([draft], boxOf(draft)) : draft);
  if (!isScan) return { drafts: shown, hasLost: false };
  const joined = joinSwallowed(shown);
  const holding = joined.filter((draft) => isDrawing(draft) && holdsSentences(draft.region, bodySize)) as RegionDraft[];
  for (const { region } of holding) region.isText = 'prose';
  const hasLost = holding.length > 0 || shown.some((draft) => draft.kind === 'text' && isBodyText(draft.size, bodySize) && !joined.includes(draft));
  return { drafts: joined, hasLost };
}
