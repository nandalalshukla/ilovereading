import { OPS } from 'pdfjs-dist';

export type OcrRegion = { x: number; y: number; width: number; height: number };
type Matrix = readonly [number, number, number, number, number, number];
type OperatorList = { fnArray: readonly number[]; argsArray: readonly unknown[] };

const maxOperators = 20_000;
const maxSaveDepth = 64;
const pixelTolerance = 1e-7;

// The current lab recognizes an image alongside ordinary text. Complex drawing,
// clipping, marked content visibility, and transparency all require a fallback.
const textOperators = new Set<number>([
  OPS.dependency,
  OPS.beginText,
  OPS.endText,
  OPS.setFont,
  OPS.setCharSpacing,
  OPS.setWordSpacing,
  OPS.setHScale,
  OPS.setLeading,
  OPS.setTextRise,
  OPS.moveText,
  OPS.setLeadingMoveText,
  OPS.setTextMatrix,
  OPS.nextLine,
  OPS.showText,
  OPS.showSpacedText,
  OPS.nextLineShowText,
  OPS.nextLineSetSpacingShowText,
  OPS.setFillGray,
  OPS.setFillRGBColor,
  OPS.setFillCMYKColor,
  OPS.setStrokeGray,
  OPS.setStrokeRGBColor,
  OPS.setStrokeCMYKColor,
]);

function readMatrix(value: unknown): Matrix | null {
  if (!Array.isArray(value) || value.length !== 6 || !Array.from(value).every(Number.isFinite)) {
    return null;
  }
  return value as unknown as Matrix;
}

function compose([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

function imageBounds([a, b, c, d, e, f]: Matrix, canvasWidth: number, canvasHeight: number): OcrRegion | null {
  const nearZero = (value: number) => Math.abs(value) <= pixelTolerance;
  const axisAligned = (nearZero(b) && nearZero(c)) || (nearZero(a) && nearZero(d));
  if (!axisAligned) return null;

  // PDF.js paints external images into a 1 × 1 square in current user space.
  const xs = [e, e + a, e + c, e + a + c];
  const ys = [f, f + b, f + d, f + b + d];
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  if (!xs.every(Number.isFinite) || !ys.every(Number.isFinite) ||
    right - left <= pixelTolerance || bottom - top <= pixelTolerance ||
    left < -pixelTolerance || top < -pixelTolerance ||
    right > canvasWidth + pixelTolerance || bottom > canvasHeight + pixelTolerance) {
    return null;
  }

  const x = Math.max(0, Math.floor(left));
  const y = Math.max(0, Math.floor(top));
  return {
    x, y,
    width: Math.min(canvasWidth, Math.ceil(right)) - x,
    height: Math.min(canvasHeight, Math.ceil(bottom)) - y,
  };
}

export function findOcrRegion(
  { fnArray, argsArray }: OperatorList,
  viewportTransform: readonly number[],
  canvasWidth: number,
  canvasHeight: number,
): OcrRegion | null {
  let current = readMatrix(viewportTransform);
  if (!current || !Number.isSafeInteger(canvasWidth) || !Number.isSafeInteger(canvasHeight) ||
    canvasWidth <= 0 || canvasHeight <= 0 || fnArray.length !== argsArray.length || fnArray.length > maxOperators) {
    return null;
  }

  const saved: Matrix[] = [];
  let region: OcrRegion | null = null;
  for (const [index, operation] of fnArray.entries()) {
    const args = argsArray[index];
    switch (operation) {
      case OPS.save:
        if (saved.length >= maxSaveDepth) return null;
        saved.push(current);
        break;
      case OPS.restore: {
        const previous = saved.pop();
        if (!previous) return null;
        current = previous;
        break;
      }
      case OPS.transform: {
        const matrix = readMatrix(args);
        if (!matrix) return null;
        current = compose(current, matrix);
        if (!current.every(Number.isFinite)) return null;
        break;
      }
      case OPS.paintImageXObject:
        if (region || !Array.isArray(args) || typeof args[0] !== 'string') return null;
        region = imageBounds(current, canvasWidth, canvasHeight);
        if (!region) return null;
        break;
      case OPS.setTextRenderingMode:
        // Modes 4–7 use the glyph outline as a clipping path.
        if (!Array.isArray(args) || ![0, 1, 2, 3].includes(args[0])) return null;
        break;
      default:
        if (!textOperators.has(operation)) return null;
    }
  }
  return saved.length === 0 ? region : null;
}
