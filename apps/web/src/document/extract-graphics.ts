import type { GraphicRegion, NormBox } from './model.ts';
import type { Glyph, Shape, UserBox as Box } from './read-operators.ts';

const maxRegions = 400;
/** Drawing closer together than this, in points, belongs to one region. */
const clusterGap = 14;
const cellSize = 6;
const maxCellsPerSide = 256;

const areaOf = (box: Box) => (box[2] - box[0]) * (box[3] - box[1]);

function union(a: Box, b: Box): Box {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

function gapBetween(a: Box, b: Box) {
  return Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3]);
}

function isRule(box: Box) {
  const thin = Math.min(box[2] - box[0], box[3] - box[1]);
  const long = Math.max(box[2] - box[0], box[3] - box[1]);
  return thin <= 4 && long >= thin * 8;
}

/** A border around most of the page must not swallow the drawings inside it. */
function encloses(outer: Box, inner: Box, crop: Box) {
  return areaOf(outer) > areaOf(crop) * 0.5 && areaOf(inner) < areaOf(outer) * 0.8 &&
    outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
}

/**
 * Connected drawing on a coarse occupancy grid, then nearby components merged.
 * The grid keeps the cost linear for maps and plots with many thousands of paths.
 */
function cluster(boxes: readonly Box[], crop: Box, gap: number): Box[] {
  if (boxes.length === 0) return [];
  const width = crop[2] - crop[0];
  const height = crop[3] - crop[1];
  const cell = Math.max(cellSize, Math.max(width, height) / maxCellsPerSide);
  const columns = Math.floor(width / cell) + 1;
  const rows = Math.floor(height / cell) + 1;
  const parent = Array.from({ length: columns * rows }, (_, index) => index);
  const find = (index: number) => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[index] !== root) {
      const next = parent[index]!;
      parent[index] = root;
      index = next;
    }
    return root;
  };
  const cellAt = (x: number, y: number) =>
    Math.min(rows - 1, Math.floor((y - crop[1]) / cell)) * columns + Math.min(columns - 1, Math.floor((x - crop[0]) / cell));

  for (const box of boxes) {
    const first = cellAt(box[0], box[1]);
    const last = cellAt(box[2], box[3]);
    const [top, bottom] = [Math.floor(first / columns), Math.floor(last / columns)];
    const [left, right] = [first % columns, last % columns];
    // A frame or tinted panel around half the page touches what it borders, not what it holds.
    const hollow = (box[2] - box[0]) * (box[3] - box[1]) > width * height * 0.5;
    const root = find(first);
    for (let row = top; row <= bottom; row += 1) {
      const step = hollow && row > top && row < bottom ? Math.max(1, right - left) : 1;
      for (let column = left; column <= right; column += step) {
        const index = row * columns + column;
        parent[find(index)] = root;
      }
    }
  }
  const bounds = new Map<number, Box>();
  for (const box of boxes) {
    const root = find(cellAt(box[0], box[1]));
    const known = bounds.get(root);
    bounds.set(root, known ? union(known, box) : box);
  }

  const merged = [...bounds.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  if (merged.length > maxRegions) return merged;
  for (let changed = true; changed;) {
    changed = false;
    for (let left = 0; left < merged.length; left += 1) {
      for (let right = merged.length - 1; right > left; right -= 1) {
        const a = merged[left]!;
        const b = merged[right]!;
        // Separate rules stay separate: only reconstruction can tell a table from an underline.
        const reach = isRule(a) || isRule(b) ? 1 : gap;
        if (gapBetween(a, b) > reach || encloses(a, b, crop) || encloses(b, a, crop)) continue;
        merged[left] = union(a, b);
        merged.splice(right, 1);
        changed = true;
      }
    }
  }
  return merged;
}

/**
 * Whether the words on a picture are invisible, as in a scan with a text layer. They are
 * painted with an invisible mode, or the picture was painted over them.
 */
function hidesText(box: Box, images: readonly Shape[], glyphs: readonly Glyph[]) {
  let hidden = 0;
  let seen = 0;
  for (const { from: [x, y], text, visible, order } of glyphs) {
    if (x < box[0] || x > box[2] || y < box[1] || y > box[3] || !text.trim()) continue;
    const covered = images.some((image) => image.order > order &&
      x >= image.box[0] && x <= image.box[2] && y >= image.box[1] && y <= image.box[3]);
    if (visible && !covered) seen += 1;
    else hidden += 1;
  }
  return hidden > seen;
}

/** Groups what was painted into pictures and drawings. */
export function extractGraphics(
  { images, vectors, glyphs }: { images: readonly Shape[]; vectors: readonly Shape[]; glyphs: readonly Glyph[] },
  crop: Box,
  toCanonical: (box: Box) => NormBox,
): { regions: GraphicRegion[]; complete: boolean } {
  const isBackdrop = ({ box }: Shape) => areaOf(box) >= areaOf(crop) * 0.95;
  // Specks cannot carry content.
  const drawn = vectors.filter((shape) =>
    !isBackdrop(shape) && Math.max(shape.box[2] - shape.box[0], shape.box[3] - shape.box[1]) >= 1);
  const pictures = images.filter(({ box }) => box[2] - box[0] >= 2 && box[3] - box[1] >= 2);

  const regions: GraphicRegion[] = [
    // Scanners often slice one picture into touching strips.
    ...cluster(pictures.map(({ box }) => box), crop, 1.5).map((box) => ({
      kind: 'image' as const, bbox: toCanonical(box), ...(hidesText(box, pictures, glyphs) ? { hiddenText: true as const } : {}),
    })),
    ...cluster(drawn.map(({ box }) => box), crop, clusterGap).map((box) => ({ kind: 'vector' as const, bbox: toCanonical(box) })),
  ];
  // Coloured paper is reported, but it must not touch the drawings on top of it.
  if (vectors.some(isBackdrop)) regions.push({ kind: 'vector', bbox: [0, 0, 1, 1] });
  return { regions: regions.slice(0, maxRegions), complete: regions.length <= maxRegions };
}
