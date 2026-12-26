import { centerInside, heightOf, median, middleOf, overlap, union, unionAll, widthOf } from './geometry.ts';
import type { Box } from './geometry.ts';
import { joinRegions, letterWidth, segmentText, takeInside, toRows, toSegments } from './layout.ts';
import type { Piece, Region, Row, Segment } from './layout.ts';
import { endsSentence } from './text.ts';

const captionLabel = /^(?:figure|fig\.?|table|chart|plate|scheme|diagram|listing|exhibit|abbildung|abb\.?|tabelle|tab\.|tafel|tableau|figura|tabla|cuadro)\s*(?:[A-Z]?\d+(?:[-–.]\d+)*[a-z]?|[ivx]+)(?![\p{L}\d])/iu;

/**
 * "Figure 3: Rainfall" names a picture, while "Figure 3 shows" only speaks of it. Without
 * punctuation, a label in bold or a line in smaller type tells the same.
 */
export function isCaption({ text, size, segments }: Row, bodySize: number) {
  const label = captionLabel.exec(text)?.[0];
  if (!label) return false;
  const rest = text.slice(label.length);
  if (/^\s*(?:[.:|—–]|$)/.test(rest)) return true;
  const pieces = segments.flatMap((segment) => segment.pieces);
  const isApart = pieces[0]!.run.bold === true && pieces.some(({ run }) => !run.bold);
  return /^\s*[\p{Lu}(]/u.test(rest) && (isApart || size < bodySize * 0.94);
}
const isCaptionSegment = (segment: Segment, bodySize: number) => toRows([segment]).some((row) => isCaption(row, bodySize));

/** Whether the text names this picture as a figure, whatever is written in it. */
export function hasCaption(picture: Box, pieces: readonly Piece[], bodySize: number) {
  return toSegments(pieces).some((segment) => isCaptionSegment(segment, bodySize) && !/^tab/i.test(segmentText(segment)) &&
    overlap(segment.box[0], segment.box[2], picture[0], picture[2]) > 0 &&
    Math.max(segment.box[1] - picture[3], picture[1] - segment.box[3]) < segment.size * 2.5 &&
    (segment.box[1] > picture[3] - segment.size || segment.box[3] < picture[1] + segment.size));
}

const axisLabel = /^[\d.,%+\-–−×°$€£\s]+\p{L}{0,3}$/u;

/** Numbers, dates and other short marks along the edge of a drawing. */
function isScale(text: string) {
  if (axisLabel.test(text)) return true;
  const marks = text.split(' ');
  return marks.length >= 2 && marks.every((mark) => mark.length <= 9 && (/\d/.test(mark) || mark.length <= 3)) &&
    marks.filter((mark) => /\d/.test(mark)).length >= marks.length * 0.6;
}

/** The short line in front of a name in a legend. It runs at half height, unlike an underline. */
function hasStroke({ box, size, pieces }: Segment, strokes: readonly Box[]) {
  return strokes.some((stroke) => widthOf(stroke) > size * 0.8 && widthOf(stroke) < size * 6 && Math.abs(middleOf(stroke) - middleOf(box)) < size * 0.3 &&
    stroke[0] > box[0] - size * 7 && stroke[2] < box[2] &&
    pieces.every((piece) => overlap(piece.box[0], piece.box[2], stroke[0], stroke[2]) < size * 0.3));
}

/** Scales, short labels and the legend stand just outside the drawing they belong to. */
function absorbLabels(region: Region, pieces: readonly Piece[], strokes: readonly Box[], bodySize: number) {
  const taken = new Set<Piece>();
  const segments = toSegments(pieces).filter((segment) => !isCaptionSegment(segment, bodySize));
  const add = (own: readonly Segment[]) => {
    for (const segment of own) {
      region.pieces.push(...segment.pieces);
      region.box = union(region.box, segment.box);
      for (const piece of segment.pieces) taken.add(piece);
      segments.splice(segments.indexOf(segment), 1);
    }
  };
  const isNear = ({ box }: Segment, by: number) => overlap(box[0], box[2], region.box[0], region.box[2]) > -by && overlap(box[1], box[3], region.box[1], region.box[3]) > -by;
  add(segments.filter((segment) => {
    if (!isNear(segment, bodySize * 1.5)) return false;
    const text = segmentText(segment);
    return isScale(text) || (text.length <= 24 && segment.size <= bodySize * 0.85);
  }));
  // The lines of a legend follow each other, below or above the drawing or between two of its parts.
  for (let found = true; found;) {
    const legend = segments.filter((segment) => isNear(segment, bodySize * 2.5) && hasStroke(segment, strokes));
    add(legend);
    for (const segment of legend) {
      region.box = unionAll([region.box, ...strokes.filter((stroke) => hasStroke(segment, [stroke]))]);
    }
    found = legend.length > 0;
  }
  return pieces.filter((piece) => !taken.has(piece));
}

const isPicture = ({ kind, box, inline }: Region, bodySize: number) =>
  kind === 'figure' && !inline && widthOf(box) >= bodySize * 6 && heightOf(box) >= bodySize * 2;

/** Too short for a line of text: the title of a drawing, a unit or the name of one of its parts. */
function isLabel(segment: Segment, bodySize: number) {
  const text = segmentText(segment);
  if (segment.size < bodySize * 0.7) return true;
  const words = text.split(' ').length;
  // A line beside a drawing that goes on in the next one.
  if (words >= 4 && /^\p{Ll}/u.test(text)) return false;
  if (text.length > 60 || words > 9 || (words > 5 && endsSentence(text)) || isCaptionSegment(segment, bodySize)) return false;
  return !(/^\d+(?:\.\d+)*\.?\s+\p{L}/u.test(text) && (segment.size > bodySize * 1.05 || segment.pieces.every(({ run }) => run.bold)));
}

const isSentencePart = (segment: Segment) => /^\p{Ll}/u.test(segmentText(segment)) && segmentText(segment).split(' ').length >= 5;

type Assembly = { box: Box; regions: Region[]; distance: number };

/** Everything drawn between a caption and the text next to it, with the labels in between. */
function collectParts(caption: Segment, step: -1 | 1, regions: readonly Region[], segments: readonly Segment[], bodySize: number): Assembly | null {
  const near = (box: Box) => step < 0 ? -box[3] : box[1];
  const far = (box: Box) => step < 0 ? -box[1] : box[3];
  type Part = { box: Box; region?: Region; segment?: Segment };
  const parts = [...regions.map((region): Part => ({ box: region.box, region })), ...segments.map((segment): Part => ({ box: segment.box, segment }))]
    .filter(({ box, segment }) => segment !== caption && near(box) > far(caption.box) - bodySize * 0.5).sort((a, b) => near(a.box) - near(b.box));
  let reach: Box = caption.box;
  let edge = far(caption.box);
  let found = null as Assembly | null;
  let waiting: Segment[] = [];
  for (const { box, region, segment } of parts) {
    if (overlap(box[0], box[2], reach[0], reach[2]) <= 0) continue;
    if (near(box) - edge > bodySize * (region && found && waiting.length === 0 ? 5 : 3)) break;
    if (region) {
      found = {
        box: unionAll([box, ...waiting.map((own) => own.box), ...found ? [found.box] : []]),
        regions: [...found?.regions ?? [], region], distance: found?.distance ?? near(box) - far(caption.box),
      };
      reach = union(reach, box);
      waiting = [];
    } else if (segment && isLabel(segment, bodySize)) waiting.push(segment);
    else break;
    edge = Math.max(edge, far(box));
  }
  if (!found) return null;
  // The title of a drawing stands close above it, in small type or centred on it.
  for (const segment of waiting) {
    const isCentred = Math.abs(segment.box[0] + segment.box[2] - found.box[0] - found.box[2]) < widthOf(found.box) * 0.1;
    // Two drawings side by side each have their own.
    const isPair = waiting.some((other) => other !== segment && Math.abs(middleOf(other.box) - middleOf(segment.box)) < segment.size * 0.3);
    if (step < 0 && (isCentred || isPair || segment.size <= bodySize * 0.95) && found.box[1] - segment.box[3] < bodySize) found.box = union(found.box, segment.box);
  }
  return found;
}

/**
 * Files draw a chart in many parts, with its scales and legend as ordinary text. This joins
 * what belongs to one picture, so that no part is lost and no label lands between sentences.
 * Returns the pieces that are left for the text.
 */
export function assembleFigures(
  regions: Region[], pieces: readonly Piece[], strokes: readonly Box[], marks: readonly Box[], bodySize: number,
): Piece[] {
  let rest = [...pieces];
  for (const region of regions) if (region.kind === 'figure' && !region.loss) rest = absorbLabels(region, rest, strokes, bodySize);
  const spots = marks.map((box): Region => ({ kind: 'figure', box, pieces: [] }));
  const drawn = () => [...regions, ...spots].filter(({ kind, loss }) => !loss && kind !== 'equation');
  if (drawn().length === 0) return rest;
  const captions = toSegments(rest).filter((segment) => isCaptionSegment(segment, bodySize) && !/^(?:tab|list|cuadro)/i.test(segmentText(segment)));
  for (const caption of captions) {
    const segments = toSegments(rest);
    const own = segments.find((segment) => segment.pieces.includes(caption.pieces[0]!));
    if (!own) continue;
    const [first] = ([-1, 1] as const).flatMap((step) => collectParts(own, step, drawn(), segments, bodySize) ?? []).sort((a, b) => a.distance - b.distance);
    if (!first) continue;
    const parts = new Set([...first.regions, ...drawn().filter(({ box }) => centerInside(box, first.box))]);
    const { inside, outside } = takeInside(rest, first.box);
    const isOnlyMarks = [...parts].every((part) => spots.includes(part)) && parts.size < 4;
    if (isOnlyMarks || inside.some((piece) => own.pieces.includes(piece)) || !toSegments(inside).every((segment) => isLabel(segment, bodySize) || !isSentencePart(segment))) continue;
    const joined = [...parts].reduce(joinRegions);
    joined.kind = 'figure';
    joined.box = union(joined.box, first.box);
    joined.pieces.push(...inside);
    regions.splice(0, regions.length, ...regions.filter((region) => !parts.has(region)), joined);
    rest = outside;
  }
  return rest;
}

/** Parts a caption from the text beside it where recognition read both as one line. */
export function cutAtPictures(segments: readonly Segment[], regions: readonly Region[], bodySize: number): Segment[] {
  const pictures = regions.filter((region) => isPicture(region, bodySize));
  return segments.flatMap((segment) => {
    const { pieces, box, size } = segment;
    const above = pictures.filter((picture) => box[1] > picture.box[3] - size && box[1] < picture.box[3] + size * 5);
    if (above.length === 0 || pieces.length < 4 || pieces[0]!.run.origin !== 'ocr') return [segment];
    const gaps = pieces.slice(1).map((piece, index) => piece.box[0] - pieces[index]!.box[2]);
    const usual = median(gaps);
    const isRestyled = (at: number) => {
      const [before, after] = [letterWidth(pieces.slice(0, at)), letterWidth(pieces.slice(at))];
      return Math.min(before.letters, after.letters) >= 12 && Math.max(before.width, after.width) > Math.min(before.width, after.width) * 1.16;
    };
    const cut = gaps.findIndex((gap, index) => gap > size * 0.3 && ((gap > usual * 1.5 && !endsSentence(pieces[index]!.text)) || isRestyled(index + 1)) && above.some(({ box: picture }) =>
      [picture[0], picture[2]].some((edge) => edge > pieces[index]!.box[2] - size && edge < pieces[index + 1]!.box[0] + size)));
    if (cut < 0) return [segment];
    return [pieces.slice(0, cut + 1), pieces.slice(cut + 1)].map((own) => ({ ...segment, pieces: own, box: unionAll(own.map((piece) => piece.box)) }));
  });
}

/**
 * Small type close below a picture and no wider than it, or a line that names the picture. It
 * moves with the picture, so that text running around both stays whole.
 */
export function findCaption(region: Region, segments: readonly Segment[], bodySize: number): Segment[] {
  if (!isPicture(region, bodySize)) return [];
  const { box } = region;
  const below = toRows(segments.filter((segment) => segment.box[1] > box[3] - bodySize * 0.5 && segment.box[3] < box[3] + bodySize * 20 &&
    segment.box[0] > box[0] - bodySize && segment.box[2] < box[2] + bodySize));
  const caption: Row[] = [];
  let bottom = box[3];
  for (const row of below) {
    const [first] = caption;
    const isSmall = row.size < bodySize * 0.94;
    if (row.box[1] - bottom > row.size * (first ? 0.6 : isCaption(row, bodySize) ? 2.5 : 1.2)) break;
    if (first ? Math.abs(row.size - first.size) > first.size * (row.segments[0]!.pieces[0]!.run.origin === 'ocr' ? 0.3 : 0.06) : !isSmall && !isCaption(row, bodySize)) break;
    caption.push(row);
    bottom = row.box[3];
  }
  return caption.flatMap((row) => row.segments);
}
