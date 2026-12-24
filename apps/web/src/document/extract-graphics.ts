import { OPS } from 'pdfjs-dist';
import type { GraphicRegion, NormBox } from './model.ts';

type Matrix = readonly [number, number, number, number, number, number];
type Box = readonly [number, number, number, number];
type OperatorList = { fnArray: readonly number[]; argsArray: readonly unknown[] };

const maxOperators = 400_000;
const maxSaveDepth = 256;
const maxRegions = 400;
/** Drawing closer together than this, in points, belongs to one region. */
const clusterGap = 14;
const cellSize = 6;
const maxCellsPerSide = 256;

const identity: Matrix = [1, 0, 0, 1, 0, 0];
const unitSquare: Box = [0, 0, 1, 1];

const paintingPaths = new Set<number>([
  OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke,
  OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke,
]);
const fillOnlyPaths = new Set<number>([OPS.fill, OPS.eoFill]);

function isNumberList(value: unknown): value is ArrayLike<number> {
  return Array.isArray(value) || ArrayBuffer.isView(value);
}

function toMatrix(value: unknown): Matrix | null {
  if (!isNumberList(value) || value.length < 6) return null;
  const [a, b, c, d, e, f] = Array.from(value);
  const matrix = [a, b, c, d, e, f];
  return matrix.every(Number.isFinite) ? matrix as unknown as Matrix : null;
}

function toBox(value: unknown): Box | null {
  if (!isNumberList(value) || value.length < 4) return null;
  const [x0, y0, x1, y1] = Array.from(value) as [number, number, number, number];
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

function compose([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

function transformBox([a, b, c, d, e, f]: Matrix, [x0, y0, x1, y1]: Box): Box {
  const xs = [a * x0 + c * y0, a * x1 + c * y0, a * x0 + c * y1, a * x1 + c * y1];
  const ys = [b * x0 + d * y0, b * x1 + d * y0, b * x0 + d * y1, b * x1 + d * y1];
  return [Math.min(...xs) + e, Math.min(...ys) + f, Math.max(...xs) + e, Math.max(...ys) + f];
}

function intersect(a: Box, b: Box): Box | null {
  const box: Box = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return box[0] <= box[2] && box[1] <= box[3] ? box : null;
}

function union(a: Box, b: Box): Box {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

function isWhite(color: unknown) {
  return typeof color === 'string' && color.toLowerCase() === '#ffffff';
}

type State = { matrix: Matrix; clip: Box; whiteFill: boolean };
type Painted = { images: Box[]; vectors: Box[]; complete: boolean };

/** Bounds of everything painted, in PDF user space, clipped to the crop box. */
function readPaintedBounds({ fnArray, argsArray }: OperatorList, crop: Box): Painted {
  const images: Box[] = [];
  const vectors: Box[] = [];
  let state: State = { matrix: identity, clip: crop, whiteFill: false };
  const saved: State[] = [];
  let pendingClip = false;
  let complete = fnArray.length <= maxOperators;

  const paint = (target: Box[], box: Box, matrix = state.matrix) => {
    const visible = intersect(transformBox(matrix, box), state.clip);
    if (visible) target.push(visible);
  };
  const save = () => {
    if (saved.length < maxSaveDepth) saved.push(state);
    else complete = false;
  };
  const enter = (matrix: unknown, bbox: unknown) => {
    save();
    const inner = toMatrix(matrix);
    if (inner) state = { ...state, matrix: compose(state.matrix, inner) };
    const bounds = toBox(bbox);
    if (bounds) state = { ...state, clip: intersect(transformBox(state.matrix, bounds), state.clip) ?? [0, 0, -1, -1] };
  };

  const count = Math.min(fnArray.length, maxOperators);
  for (let index = 0; index < count; index += 1) {
    const args = Array.isArray(argsArray[index]) ? argsArray[index] as unknown[] : [];
    switch (fnArray[index]) {
      case OPS.save:
        save();
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
      case OPS.endGroup:
        state = saved.pop() ?? state;
        break;
      case OPS.transform: {
        const matrix = toMatrix(args);
        if (matrix) state = { ...state, matrix: compose(state.matrix, matrix) };
        break;
      }
      case OPS.paintFormXObjectBegin:
        enter(args[0], args[1]);
        break;
      case OPS.beginGroup: {
        const group = (args[0] ?? {}) as { matrix?: unknown; bbox?: unknown };
        enter(group.matrix, group.bbox);
        break;
      }
      case OPS.setFillRGBColor:
        state = { ...state, whiteFill: isWhite(args[0]) };
        break;
      case OPS.setFillColorN:
      case OPS.setFillTransparent:
        state = { ...state, whiteFill: false };
        break;
      case OPS.clip:
      case OPS.eoClip:
        pendingClip = true;
        break;
      case OPS.constructPath: {
        const operation = args[0] as number;
        const bounds = toBox(args[2]);
        // Paper-coloured fills are background, not content.
        if (bounds && paintingPaths.has(operation) && !(state.whiteFill && fillOnlyPaths.has(operation))) {
          paint(vectors, bounds);
        }
        if (pendingClip && bounds) {
          state = { ...state, clip: intersect(transformBox(state.matrix, bounds), state.clip) ?? [0, 0, -1, -1] };
        }
        pendingClip = false;
        break;
      }
      case OPS.shadingFill:
        if (state.clip[0] <= state.clip[2]) vectors.push(state.clip);
        break;
      case OPS.paintSolidColorImageMask:
        paint(vectors, unitSquare);
        break;
      case OPS.paintImageXObject:
      case OPS.paintImageMaskXObject:
      case OPS.paintInlineImageXObject:
        paint(images, unitSquare);
        break;
      case OPS.paintImageXObjectRepeat: {
        const [, scaleX, scaleY, positions] = args as [unknown, number, number, ArrayLike<number>];
        for (let at = 0; at + 1 < positions.length; at += 2) {
          paint(images, unitSquare, compose(state.matrix, [scaleX, 0, 0, scaleY, positions[at]!, positions[at + 1]!]));
        }
        break;
      }
      case OPS.paintImageMaskXObjectRepeat: {
        const [, a, b, c, d, positions] = args as [unknown, number, number, number, number, ArrayLike<number>];
        for (let at = 0; at + 1 < positions.length; at += 2) {
          paint(images, unitSquare, compose(state.matrix, [a, b, c, d, positions[at]!, positions[at + 1]!]));
        }
        break;
      }
      case OPS.paintImageMaskXObjectGroup:
      case OPS.paintInlineImageXObjectGroup: {
        const entries = (fnArray[index] === OPS.paintImageMaskXObjectGroup ? args[0] : args[1]) as { transform?: unknown }[];
        for (const entry of entries) {
          const matrix = toMatrix(entry.transform);
          if (matrix) paint(images, unitSquare, compose(state.matrix, matrix));
        }
        break;
      }
    }
  }
  return { images, vectors, complete };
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
  const area = (box: Box) => (box[2] - box[0]) * (box[3] - box[1]);
  return area(outer) > area(crop) * 0.5 && area(inner) < area(outer) * 0.8 &&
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

export function extractGraphics(
  operators: OperatorList,
  crop: Box,
  toCanonical: (box: Box) => NormBox,
): { regions: GraphicRegion[]; complete: boolean } {
  const painted = readPaintedBounds(operators, crop);
  const pageArea = (crop[2] - crop[0]) * (crop[3] - crop[1]);
  const area = (box: Box) => (box[2] - box[0]) * (box[3] - box[1]);
  // A fill covering the whole page is paper colour. Specks cannot carry content.
  const vectors = painted.vectors.filter((box) =>
    area(box) < pageArea * 0.95 && Math.max(box[2] - box[0], box[3] - box[1]) >= 1);
  const images = painted.images.filter((box) => box[2] - box[0] >= 2 && box[3] - box[1] >= 2);

  const regions: GraphicRegion[] = [
    // Scanners often slice one picture into touching strips.
    ...cluster(images, crop, 1.5).map((box) => ({ kind: 'image' as const, bbox: toCanonical(box) })),
    ...cluster(vectors, crop, clusterGap).map((box) => ({ kind: 'vector' as const, bbox: toCanonical(box) })),
  ];
  return { regions: regions.slice(0, maxRegions), complete: painted.complete && regions.length <= maxRegions };
}
