import { OPS } from 'pdfjs-dist';
import { describe, expect, it } from 'vitest';
import { findOcrRegion } from './ocr-region';

type Operator = readonly [number, unknown?];
const paint: Operator = [OPS.paintImageXObject, ['img_p2_1', 912, 232]];
const pageViewport = [2, 0, 0, -2, 0, 1200];

function crop(operators: readonly Operator[], viewport: readonly number[] = pageViewport) {
  return findOcrRegion({
    fnArray: operators.map(([op]) => op),
    argsArray: operators.map(([, args]) => args),
  }, viewport, 960, 1200);
}

describe('findOcrRegion', () => {
  it('rounds one external image outward in the mixed scan preview', () => {
    expect(crop([
      [OPS.beginText],
      [OPS.dependency, ['g_d0_f1']],
      [OPS.setFont, ['g_d0_f1', 18]],
      [OPS.moveText, [54, 525]],
      [OPS.showText],
      [OPS.endText],
      [OPS.save],
      [OPS.transform, [406, 0, 0, 103.281, 37, 350]],
      [OPS.dependency, ['img_p2_1']],
      paint,
      [OPS.restore],
    ])).toEqual({ x: 74, y: 293, width: 812, height: 207 });
  });

  it('composes transforms and restores the enclosing graphics state', () => {
    expect(crop([
      [OPS.save],
      [OPS.transform, [1, 0, 0, 1, 5, 10]],
      [OPS.save],
      [OPS.transform, [1, 0, 0, 1, 50, 40]],
      [OPS.restore],
      [OPS.transform, [10, 0, 0, 8, 3, 4]],
      paint,
      [OPS.restore],
    ], [2, 0, 0, -2, 0, 200])).toEqual({ x: 16, y: 156, width: 20, height: 16 });
  });

  it('maps quarter-turn rotation and viewport origin offsets', () => {
    expect(crop([
      [OPS.transform, [10, 0, 0, 8, 12, 15]],
      paint,
    ], [0, 2, 2, 0, -20, -10])).toEqual({ x: 10, y: 14, width: 16, height: 20 });
  });

  it.each([
    OPS.clip,
    OPS.eoClip,
    OPS.paintFormXObjectBegin,
    OPS.beginGroup,
    OPS.beginMarkedContentProps,
    OPS.setGState,
    OPS.paintInlineImageXObject,
    OPS.paintImageMaskXObject,
    OPS.paintImageXObjectRepeat,
    10_000,
  ])('declines an unsupported operator %s even after a candidate image', (operation) => {
    expect(crop([paint, [operation]])).toBeNull();
  });

  it('declines text clipping, repeated images, and pages without an external image', () => {
    expect(crop([[OPS.setTextRenderingMode, [4]], paint])).toBeNull();
    expect(crop([paint, paint])).toBeNull();
    expect(crop([[OPS.beginText], [OPS.endText]])).toBeNull();
  });

  it.each([
    [10, 2, 0, 8, 12, 15], // shear
    [10, 0, 0, 8, -1, 15], // partly outside the canvas
    [10, 0, 0, 0, 12, 15], // zero height
    [10, 0, 0, 8, 12, Number.NaN],
    [10, 0, 0, 8, 12],
  ])('declines invalid or unsupported matrix %j', (...matrix) => {
    expect(crop([[OPS.transform, matrix], paint])).toBeNull();
  });

  it('declines invalid bounds, unbalanced state, and excessive analysis depth', () => {
    expect(findOcrRegion({ fnArray: [OPS.paintImageXObject], argsArray: [] }, pageViewport, 960, 1200)).toBeNull();
    expect(findOcrRegion({ fnArray: [], argsArray: [] }, pageViewport, 0, 1200)).toBeNull();
    expect(crop([[OPS.save], paint])).toBeNull();
    expect(crop([[OPS.restore], paint])).toBeNull();
    expect(crop(Array<Operator>(65).fill([OPS.save]))).toBeNull();
    expect(crop(Array<Operator>(20_001).fill([OPS.dependency]))).toBeNull();
  });
});
