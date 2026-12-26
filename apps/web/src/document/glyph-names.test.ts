import { describe, expect, test } from 'vitest';
import { GlyphNames } from './glyph-names.ts';
import type { Ink } from './glyph-names.ts';
import type { Glyph } from './read-operators.ts';

const glyph = (text: string, code: number): Glyph =>
  ({ text, code, from: [0, 0], to: [5, 0], size: 10, visible: true, clipped: false, font: 'f1', drawnAs: text, order: 0 });
const read = (fontName: string, text: string, code: number, ink: Ink | null = null) =>
  new GlyphNames(() => fontName, () => ink).read(glyph(text, code));

const slash: Ink = { left: 0.05, right: 0.44, bottom: -0.25, top: 0.75 };
const six: Ink = { left: 0.04, right: 0.46, bottom: -0.02, top: 0.68 };

describe('names of characters', () => {
  test('the symbol fonts of the AMS are read by their codes', () => {
    expect(read('MSAM10', '6', 0x36)).toBe('⩽');
    expect(read('MSAM10', '>', 0x3e)).toBe('⩾');
    expect(read('MSBM10', 'R', 0x52)).toBe('R');
    expect(read('MSBM10', '(', 0x28)).toBe('⊊');
  });

  test('the symbol font of TeX is read by its codes where the file gives no names', () => {
    expect(read('CMSY10', '6', 0x36)).toBe('\u0338');
    expect(read('CMSY10', 'p', 0x70)).toBe('√');
    expect(read('CMSY10', '\x7f', 0x7f)).toBe('♠');
    expect(read('CMSY8', 'A', 0x41)).toBe('A');
    expect(read('CMSY10', '{', 0x66)).toBe('{');
    expect(read('CMSY10', '7', 0x37)).toBeNull();
  });

  test('a name that the file gives itself stays', () => {
    expect(read('MSAM10', '⩽', 0x36)).toBe('⩽');
    expect(read('CMR10', '6', 0x36)).toBe('6');
  });

  test('letters of a font of signs are not believed', () => {
    expect(read('MathematicalPi-One', 'p', 0x70)).toBeNull();
    expect(read('MSAM10', '\x1f', 0x5e)).not.toBe('\x1f');
  });

  test('a name that the drawing contradicts is replaced where the font is known', () => {
    expect(read('CMMI10', '=', 0x3d, slash)).toBe('/');
    expect(read('Unnamed', '=', 0x3d, slash)).toBe('/');
    expect(read('CMMI10', '=', 0x3d, { left: 0.05, right: 0.7, bottom: 0.13, top: 0.37 })).toBe('=');
  });

  test('and marked as unsure everywhere else', () => {
    expect(read('Unnamed', '.', 0x99, six)).toBeNull();
    expect(read('Unnamed', '6', 0x36, six)).toBe('6');
    expect(read('Unnamed', '=', 0x99, null)).toBe('=');
  });

  test('the fonts that Acrobat makes for a scan have shapes of their own', () => {
    expect(read('Fd123456', '.', 0x2e, six)).toBe('.');
  });
});
