import { heightOf, middleOf, overlap, unionAll, widthOf } from './geometry.ts';
import { piecesOf, segmentText } from './layout.ts';
import type { Region, Segment } from './layout.ts';

/** On the same line of text, although a fraction or an icon may be taller than the line. */
function isLevel(segment: Segment, region: Region) {
  const shared = overlap(segment.box[1], segment.box[3], region.box[1], region.box[3]);
  return shared > Math.min(heightOf(segment.box), heightOf(region.box)) * 0.5;
}

function addTo(segment: Segment, region: Region) {
  segment.inline = [...segment.inline ?? [], region];
  // Only sideways, because a tall fraction must not move the line it stands in.
  segment.box = [Math.min(segment.box[0], region.box[0]), segment.box[1], Math.max(segment.box[2], region.box[2]), segment.box[3]];
}

/**
 * Puts tick boxes, icons and fractions into the line of text they belong to, so nothing later
 * can part them. Returns the segments, and the regions that stand alone.
 */
export function attachInline(all: readonly Segment[], regions: readonly Region[]): { segments: Segment[]; alone: Region[] } {
  const segments = [...all];
  const alone: Region[] = [];
  for (const region of [...regions].sort((a, b) => a.box[0] - b.box[0])) {
    let before: { segment: Segment; gap: number } | undefined;
    let after: { segment: Segment; gap: number } | undefined;
    const level = segments.filter((segment) => isLevel(segment, region))
      .sort((a, b) => Math.abs(middleOf(a.box) - middleOf(region.box)) - Math.abs(middleOf(b.box) - middleOf(region.box)));
    const [nearest] = level;
    const line = level.filter((segment) => isLevel(segment, { ...region, box: nearest!.box }));
    const within = line.find(({ box }) => box[0] < region.box[0] && box[2] > region.box[2]);
    if (within) {
      addTo(within, region);
      continue;
    }
    for (const segment of line) {
      const left = region.box[0] - segment.box[2];
      const right = segment.box[0] - region.box[2];
      if (right > left && (!after || right < after.gap)) after = { segment, gap: right };
      if (left >= right && (!before || left < before.gap)) before = { segment, gap: left };
    }
    const reach = nearest?.size ?? 0;
    if (before && after && before.gap < reach * 1.2 && after.gap < reach * 1.2) {
      addTo(before.segment, region);
      const { segment } = after;
      before.segment.pieces = [...before.segment.pieces, ...segment.pieces];
      before.segment.inline = [...before.segment.inline ?? [], ...segment.inline ?? []];
      before.segment.box = [before.segment.box[0], Math.min(before.segment.box[1], segment.box[1]), segment.box[2], Math.max(before.segment.box[3], segment.box[3])];
      segments.splice(segments.indexOf(segment), 1);
    } else if (after && after.gap < reach * 2.5 && (!before || after.gap <= before.gap * 1.5)) addTo(after.segment, region);
    else if (before && before.gap < reach * 2) addTo(before.segment, region);
    else alone.push(region);
  }
  return { segments, alone };
}

/**
 * Boxes to tick in columns of their own beside short lines, with their headings above. Which
 * answer a box stands for shows only in its column, so the whole is kept as one picture.
 */
export function findAnswerGrid(segments: readonly Segment[], regions: readonly Region[], bodySize: number): { grid: Region; used: Set<Segment | Region> } | null {
  const narrow = regions.filter(({ kind, box, pieces, loss }) =>
    kind === 'figure' && !loss && pieces.length === 0 && widthOf(box) <= bodySize * 3);
  const boxes = narrow.filter(({ box }) => segments.some((segment) => segment.box[2] < box[0] && overlap(segment.box[1], segment.box[3], box[1], box[3]) > 0));
  if (boxes.length < 2) return null;
  const area = unionAll(boxes.map(({ box }) => box));
  const level = segments.filter(({ box }) => middleOf(box) > area[1] && middleOf(box) < area[3]);
  const isColumnHead = ({ box }: Segment) => box[3] <= area[1] + 2 && area[1] - box[3] < bodySize * 2.5 && box[2] - box[0] < bodySize * 6 &&
    boxes.some((region) => Math.abs((box[0] + box[2]) / 2 - (region.box[0] + region.box[2]) / 2) < bodySize * 1.5);
  const heads = segments.filter(isColumnHead);
  // Text to the right of the boxes, or running from line to line, shows that they are something else.
  const runsOn = level.filter((segment) => /^\p{Ll}/u.test(segmentText(segment))).length;
  if (level.length < 2 && heads.length < 2 || level.some(({ box }) => box[2] > area[0]) || runsOn > level.length * 0.3) return null;
  const members = [...level, ...heads];
  const box = unionAll([area, ...members.map((segment) => segment.box)]);
  if (segments.some((segment) => !members.includes(segment) && overlap(segment.box[1], segment.box[3], box[1], box[3]) > heightOf(segment.box) * 0.5)) return null;
  return {
    grid: { kind: 'table', box, pieces: members.flatMap(piecesOf) },
    used: new Set<Segment | Region>([...members, ...boxes]),
  };
}
