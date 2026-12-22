import { expect, it } from 'vitest';
import { selectOcr } from './ocr-selection';

it.each([
  ['scanned', { text: '', truncated: false }, true],
  ['scanned', { text: ' \uFFFD ---', truncated: false }, true],
  ['mixed', { text: 'Field notes', truncated: false }, true],
  ['digital', { text: '界', truncated: false }, false],
  ['no-raster', { text: '', truncated: false }, false],
  ['unknown', undefined, true],
  ['unknown', { text: '', truncated: true }, true],
  ['unknown', { text: '', truncated: false }, undefined],
] as const)('classifies a page as %s given text and raster evidence', (expected, text, hasRaster) => {
  expect(selectOcr(text, hasRaster)).toBe(expected);
});
