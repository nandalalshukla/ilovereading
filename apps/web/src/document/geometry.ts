import type { NormBox, SourcePage, TextRun } from './model.ts';
import { isRightToLeft } from './text.ts';

/** [left, top, right, bottom] in points, in the frame where the page's text reads left to right. */
export type Box = readonly [number, number, number, number];
/** Clockwise quarter turns that bring the page's text upright. */
export type Turns = 0 | 1 | 2 | 3;

export const widthOf = (box: Box) => box[2] - box[0];
export const heightOf = (box: Box) => box[3] - box[1];
export const areaOf = (box: Box) => widthOf(box) * heightOf(box);
export const middleOf = (box: Box) => (box[1] + box[3]) / 2;

export function union(a: Box, b: Box): Box {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

export function unionAll(boxes: readonly Box[]): Box {
  return boxes.reduce(union);
}

export function overlap(a0: number, a1: number, b0: number, b1: number) {
  return Math.min(a1, b1) - Math.max(a0, b0);
}

export function overlapArea(a: Box, b: Box) {
  return Math.max(0, overlap(a[0], a[2], b[0], b[2])) * Math.max(0, overlap(a[1], a[3], b[1], b[3]));
}

export function centerInside(box: Box, outer: Box, margin = 0) {
  const x = (box[0] + box[2]) / 2;
  const y = (box[1] + box[3]) / 2;
  return x >= outer[0] - margin && x <= outer[2] + margin && y >= outer[1] - margin && y <= outer[3] + margin;
}

export function median(values: readonly number[], fallback = 0) {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

export type Frame = { width: number; height: number; toFrame: (box: NormBox) => Box; toSource: (box: Box) => NormBox };

export function makeFrame({ width, height }: Pick<SourcePage, 'width' | 'height'>, turns: Turns): Frame {
  const sideways = turns % 2 === 1;
  const frameWidth = sideways ? height : width;
  const frameHeight = sideways ? width : height;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const turn = ([x0, y0, x1, y1]: NormBox, count: number): NormBox => {
    if (count === 1) return [1 - y1, x0, 1 - y0, x1];
    if (count === 2) return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
    if (count === 3) return [y0, 1 - x1, y1, 1 - x0];
    return [x0, y0, x1, y1];
  };
  return {
    width: frameWidth,
    height: frameHeight,
    toFrame(box) {
      const [x0, y0, x1, y1] = turn(box, turns);
      return [x0 * frameWidth, y0 * frameHeight, x1 * frameWidth, y1 * frameHeight];
    },
    toSource([x0, y0, x1, y1]) {
      return turn(
        [clamp(x0 / frameWidth), clamp(y0 / frameHeight), clamp(x1 / frameWidth), clamp(y1 / frameHeight)],
        (4 - turns) % 4,
      );
    },
  };
}

type Direction = 'across' | 'along' | 'neither' | 'unclear';

/** Clockwise quarter turns that bring text of the file upright, or null for slanted text. */
function turnsOf({ angle = 0 }: TextRun): Turns | null {
  const turns = (360 - angle) / 90 % 4;
  return Math.abs(turns - Math.round(turns)) < 0.05 ? Math.round(turns) % 4 as Turns : null;
}

/** How one run lies on the unrotated page. Recognized words show it only by their shape. */
function directionOf(run: TextRun, page: SourcePage): Direction {
  if (run.origin === 'digital') {
    const turns = turnsOf(run);
    return turns === null ? 'neither' : turns % 2 === 0 ? 'across' : 'along';
  }
  if (run.text.trim().length < 3) return 'unclear';
  const width = (run.bbox[2] - run.bbox[0]) * page.width;
  const height = (run.bbox[3] - run.bbox[1]) * page.height;
  if (height > width * 1.5) return 'along';
  // A short word such as "the" is nearly square whichever way it lies.
  return width > height * 1.2 ? 'across' : 'unclear';
}

export type Orientation = { turns: Turns; certain: boolean; offAxis: Set<TextRun> };

/**
 * The file states the direction of its own text. For recognized text it comes from the shape of
 * the words and the direction in which they advance. The page's own rotation decides only where
 * both are silent, because scanners and printers often set it wrongly.
 */
export function findOrientation(page: SourcePage): Orientation {
  const weight: Record<Direction, number> = { across: 0, along: 0, neither: 0, unclear: 0 };
  const directions = page.runs.map((run) => {
    const direction = directionOf(run, page);
    weight[direction] += run.text.length;
    return direction;
  });
  const sideways = weight.along > weight.across;
  const main: Direction = sideways ? 'along' : 'across';
  const other: Direction = sideways ? 'across' : 'along';
  const offAxis = new Set(page.runs.filter((_, index) =>
    directions[index] === other || directions[index] === 'neither'));

  const stated = [0, 0, 0, 0];
  for (const run of page.runs) if (run.origin === 'digital' && !offAxis.has(run)) stated[turnsOf(run)!]! += run.text.length;
  if (Math.max(...stated) > 0) {
    const turns = stated.indexOf(Math.max(...stated)) as Turns;
    for (const run of page.runs) if (run.origin === 'digital' && turnsOf(run) !== turns) offAxis.add(run);
    return { turns, certain: true, offAxis };
  }

  let forward = 0;
  let backward = 0;
  for (let index = 1; index < page.runs.length; index += 1) {
    const previous = page.runs[index - 1]!;
    const run = page.runs[index]!;
    if (directions[index] !== main && directions[index - 1] !== main) continue;
    if (offAxis.has(run) || offAxis.has(previous) || isRightToLeft(run.text) || isRightToLeft(previous.text)) continue;
    const size = Math.max(run.fontSize, previous.fontSize) * page.height;
    const dx = (run.bbox[0] + run.bbox[2] - previous.bbox[0] - previous.bbox[2]) / 2 * page.width;
    const dy = (run.bbox[1] + run.bbox[3] - previous.bbox[1] - previous.bbox[3]) / 2 * page.height;
    const along = sideways ? -dy : dx;
    const across = sideways ? dx : dy;
    // Only words a space apart count, or lines of two columns drawn out of order would flip the page.
    const extent = (box: NormBox) => sideways ? (box[3] - box[1]) * page.height : (box[2] - box[0]) * page.width;
    const gap = Math.abs(along) - (extent(run.bbox) + extent(previous.bbox)) / 2;
    if (Math.abs(across) < size * 0.5) {
      if (gap > size * 0.8) continue;
      if (along > 0) forward += 1;
      else backward += 1;
    } else if (sideways && Math.abs(across) < size * 3) {
      if (across > 0) forward += 0.5;
      else backward += 0.5;
    }
  }
  const declared = (page.rotation ?? 0) / 90 as Turns;
  const shapeless = weight.along + weight.across === 0;
  if (forward === 0 && backward === 0 && declared > 0 && (shapeless || (declared % 2 === 1) === sideways)) {
    return { turns: declared, certain: true, offAxis };
  }
  const reversed = backward > forward * 2 && backward >= (sideways ? 1 : 2);
  if (!sideways) return { turns: reversed ? 2 : 0, certain: true, offAxis };
  const certain = Math.max(forward, backward) >= 1 && (reversed || forward > backward * 2);
  if (!certain && declared % 2 === 1) return { turns: declared, certain: true, offAxis };
  return { turns: reversed ? 3 : 1, certain, offAxis };
}
