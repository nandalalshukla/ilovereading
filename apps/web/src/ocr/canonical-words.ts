import type { NormBox, TextRun } from '../document/model';
import type { OcrWord } from '../english-ocr';

/**
 * How a raster was drawn. Both fields come from the PDF.js viewport used to render it,
 * so /Rotate, manual turns, crop box offsets and a cropped raster are already in them.
 */
export type RasterPlacement = {
  /** PDF user space to raster pixels. A raster cropped at (x, y) has -x, -y in its offsets. */
  transform: readonly number[];
  /** Crop box in user space: [xMin, yMin, xMax, yMax], y pointing up. */
  viewBox: readonly number[];
};

type Point = readonly [number, number];

const clamp = (value: number) => Math.min(1, Math.max(0, value));

function boxAround([x0, y0]: Point, [x1, y1]: Point): NormBox {
  return [
    clamp(Math.min(x0, x1)), clamp(Math.min(y0, y1)),
    clamp(Math.max(x0, x1)), clamp(Math.max(y0, y1)),
  ];
}

function readPlacement({ transform, viewBox }: RasterPlacement) {
  const [a = NaN, b = NaN, c = NaN, d = NaN, e = NaN, f = NaN] = transform;
  const [left = NaN, bottom = NaN, right = NaN, top = NaN] = viewBox;
  const determinant = a * d - b * c;
  const width = right - left;
  const height = top - bottom;
  if (!Number.isFinite(e + f + determinant) || determinant === 0 || !(width > 0) || !(height > 0)) {
    throw new Error('Invalid raster placement.');
  }
  return { a, b, c, d, e, f, determinant, left, top, bottom, width, height };
}

/** Raster pixels to the canonical page: unrotated crop box, top-left origin, 0–1. */
function toCanonicalPoint(placement: ReturnType<typeof readPlacement>, x: number, y: number): Point {
  const { a, b, c, d, e, f, determinant, left, top, width, height } = placement;
  const userX = (d * (x - e) - c * (y - f)) / determinant;
  const userY = (a * (y - f) - b * (x - e)) / determinant;
  return [(userX - left) / width, (top - userY) / height];
}

/** Canonical box to raster pixels, unclamped and unrounded. */
export function toRasterBox(box: NormBox, placement: RasterPlacement) {
  const { a, b, c, d, e, f, left, top, width, height } = readPlacement(placement);
  const project = (x: number, y: number): Point => {
    const userX = left + x * width;
    const userY = top - y * height;
    return [a * userX + c * userY + e, b * userX + d * userY + f];
  };
  const [x0, y0] = project(box[0], box[1]);
  const [x1, y1] = project(box[2], box[3]);
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

/** Raster pixels to a canonical box. */
export function toCanonicalBox({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }, raster: RasterPlacement): NormBox {
  const placement = readPlacement(raster);
  return boxAround(toCanonicalPoint(placement, x0, y0), toCanonicalPoint(placement, x1, y1));
}

/** Turns recognized words in raster pixels into canonical runs. Words without text are omitted. */
export function toCanonicalRuns(words: readonly OcrWord[], raster: RasterPlacement): TextRun[] {
  const placement = readPlacement(raster);
  const pixelsPerUnit = Math.sqrt(Math.abs(placement.determinant));
  return words.flatMap(({ text, confidence, bbox, lineHeight }) => {
    if (!text.trim()) return [];
    const run: TextRun = {
      text,
      bbox: boxAround(
        toCanonicalPoint(placement, bbox.x0, bbox.y0),
        toCanonicalPoint(placement, bbox.x1, bbox.y1),
      ),
      origin: 'ocr',
      fontSize: clamp((lineHeight > 0 ? lineHeight : bbox.y1 - bbox.y0) / pixelsPerUnit / placement.height),
      confidence: Math.min(100, Math.max(0, confidence)),
    };
    return [run];
  });
}
