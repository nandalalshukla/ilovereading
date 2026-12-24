import { areaOf, centerInside, heightOf, middleOf, overlap, overlapArea } from './geometry.ts';
import type { Box, Frame } from './geometry.ts';
import type { Region } from './layout.ts';
import type { PageEntry } from './model.ts';
import type { Column } from './paragraphs.ts';

/**
 * Turns form entries, comments and stamps into pictures of the source. Tick boxes take the place
 * of the drawing below them. An entry inside a picture that is shown anyway needs no other one.
 */
export function readEntries(entries: readonly PageEntry[], regions: readonly Region[], backdrops: readonly Region[], frame: Frame) {
  const rest = [...regions];
  const ticks: Region[] = [];
  const others: Region[] = [];
  for (const { bbox, text, tickBox } of entries) {
    const box = frame.toFrame(bbox);
    const label = text === undefined ? {} : { label: text };
    if (tickBox) {
      const drawn = rest.find((region) => !region.loss && region.pieces.length === 0 && areaOf(region.box) < areaOf(box) * 3 &&
        overlapArea(region.box, box) > Math.min(areaOf(region.box), areaOf(box)) * 0.5);
      if (drawn) rest.splice(rest.indexOf(drawn), 1);
      ticks.push({ kind: 'figure', box, pieces: [], inline: 'mark', ...label });
      continue;
    }
    const around = [...rest, ...backdrops].find((region) => centerInside(box, region.box));
    if (!around) others.push({ kind: 'figure', box, pieces: [], loss: 'annotation', ...label });
    else if (rest.includes(around) && !around.loss && around.pieces.length === 0 && areaOf(around.box) < areaOf(box) * 2.5) {
      // The field itself is drawn as a box or a line.
      rest.splice(rest.indexOf(around), 1, { ...around, loss: 'annotation', ...label });
    }
  }
  return { regions: rest, ticks, others };
}

/** Puts entries after the line they stand in, or else after the nearest line above them. */
export function placeEntries(columns: readonly Column[], entries: readonly Region[]): Region[] {
  const placed = new Set<Region>();
  const unplaced: Region[] = [];
  const order = [...entries].sort((a, b) => middleOf(a.box) - middleOf(b.box) || a.box[0] - b.box[0]);
  for (const region of order) {
    const { box } = region;
    let best: { column: Column; index: number; distance: number } | undefined;
    for (const column of columns) {
      for (const [index, item] of column.items.entries()) {
        const other: Box = 'row' in item ? item.row.box : item.region.box;
        if ('region' in item && placed.has(item.region)) continue;
        const isLevel = overlap(other[1], other[3], box[1], box[3]) > Math.min(heightOf(other), heightOf(box)) * 0.5 && other[0] < box[2];
        const apart = Math.max(0, box[0] - other[2], other[0] - box[2]);
        // On the same line, a label far to the left is still nearer than any other line.
        const distance = isLevel ? apart / 1000 : middleOf(other) < middleOf(box) ? 1 + middleOf(box) - middleOf(other) + apart * 3 : Infinity;
        if (distance < (best?.distance ?? Infinity)) best = { column, index, distance };
      }
    }
    if (!best) {
      unplaced.push(region);
      continue;
    }
    const { column, index } = best;
    let at = index + 1;
    for (let next = column.items[at]; next && 'region' in next && placed.has(next.region); next = column.items[at]) at += 1;
    column.items.splice(at, 0, { region });
    placed.add(region);
  }
  return unplaced;
}
