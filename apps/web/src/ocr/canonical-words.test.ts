import { describe, expect, it } from 'vitest';
import type { NormBox } from '../document/model';
import { toCanonicalRuns, toRasterBox } from './canonical-words';

// A 396 × 612 pt crop box that starts at (60, 40), drawn at 2 pixels per point.
const viewBox = [60, 40, 456, 652];
const box: NormBox = [0.25, 0.1, 0.5, 0.15];
// PDF.js viewport transforms for each total clockwise rotation, and where the box lands.
const rotations = [
  { rotation: 0, transform: [2, 0, 0, -2, -120, 1304], raster: { x0: 198, y0: 122.4, x1: 396, y1: 183.6 } },
  { rotation: 90, transform: [0, 2, 2, 0, -80, -120], raster: { x0: 1040.4, y0: 198, x1: 1101.6, y1: 396 } },
  { rotation: 180, transform: [-2, 0, 0, 2, 912, -80], raster: { x0: 396, y0: 1040.4, x1: 594, y1: 1101.6 } },
  { rotation: 270, transform: [0, -2, -2, 0, 1304, 912], raster: { x0: 122.4, y0: 396, x1: 183.6, y1: 594 } },
];

const word = (bbox: { x0: number; y0: number; x1: number; y1: number }, text = 'Ledger') =>
  ({ text, confidence: 91, bbox, lineHeight: 24.48 });

function expectBox(actual: readonly number[] | undefined, expected: readonly number[]) {
  expect(actual).toHaveLength(4);
  actual?.forEach((value, index) => expect(value).toBeCloseTo(expected[index] ?? NaN, 10));
}

describe('toCanonicalRuns', () => {
  it.each(rotations)('returns the unrotated crop box position at rotation $rotation', ({ transform, raster }) => {
    const [run] = toCanonicalRuns([word(raster)], { transform, viewBox });
    expect(run).toMatchObject({ text: 'Ledger', origin: 'ocr', confidence: 91 });
    expectBox(run?.bbox, box);
    // 24.48 pixels are 12.24 pt, 2% of the unrotated height in every orientation.
    expect(run?.fontSize).toBeCloseTo(0.02, 10);
  });

  it.each(rotations)('adds back the origin of a cropped raster at rotation $rotation', ({ transform, raster }) => {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = transform;
    const cropped = { x0: raster.x0 - 100, y0: raster.y0 - 90, x1: raster.x1 - 100, y1: raster.y1 - 90 };
    const [run] = toCanonicalRuns([word(cropped)], { transform: [a, b, c, d, e - 100, f - 90], viewBox });
    expectBox(run?.bbox, box);
  });

  it.each(rotations)('projects a canonical box back to pixels at rotation $rotation', ({ transform, raster }) => {
    const actual = toRasterBox(box, { transform, viewBox });
    expectBox([actual.x0, actual.y0, actual.x1, actual.y1], [raster.x0, raster.y0, raster.x1, raster.y1]);
  });

  it('keeps boxes on the page, skips blank words and falls back to the word height', () => {
    const placement = { transform: [2, 0, 0, -2, -120, 1304], viewBox };
    const runs = toCanonicalRuns([
      { ...word({ x0: -4, y0: 1200, x1: 100, y1: 1240 }), lineHeight: 0 },
      word({ x0: 1, y0: 1, x1: 9, y1: 9 }, ' '),
    ], placement);
    expect(runs).toHaveLength(1);
    expectBox(runs[0]?.bbox, [0, 1200 / 1224, 100 / 792, 1]);
    expect(runs[0]?.fontSize).toBeCloseTo(40 / 1224, 10);
  });

  it('rejects a placement that cannot be inverted', () => {
    expect(() => toCanonicalRuns([], { transform: [0, 0, 0, 0, 0, 0], viewBox })).toThrow();
    expect(() => toCanonicalRuns([], { transform: [1, 0, 0, -1, 0, 0], viewBox: [0, 0, 0, 10] })).toThrow();
  });
});
