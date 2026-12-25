import { describe, expect, test } from 'vitest';
import { GlyphMatcher } from './match-glyphs.ts';
import type { Glyph } from './read-operators.ts';

const line = (text: string, options: Partial<Glyph> = {}): Glyph[] => [...text].map((letter, index) => ({
  text: letter, from: [index * 5, 0], to: [index * 5 + 5, 0], size: 10, visible: true, clipped: false, font: 'f1', drawnAs: letter, code: 0, order: index, ...options,
}));
const find = (glyphs: Glyph[], text: string) => new GlyphMatcher(glyphs).find(text, 0, 0)?.text;

describe('hyphens that PDF.js leaves out', () => {
  test('a drawn soft hyphen is a hyphen, within a word and at the end of a line', () => {
    expect(find(line('dot\u00ADboom'), 'dotboom')).toBe('dot-boom');
    expect(find(line('three\u00AD'), 'three')).toBe('three-');
  });

  test('the gap that it seems to leave is not a space', () => {
    expect(find(line('cash\u00ADstrapped'), 'cashstrap ped')).toBe('cash-strapped');
  });

  test('one that shows nothing stays out, like other invisible characters', () => {
    expect(find(line('co\u00ADoperate', { visible: false }), 'cooperate')).toBe('cooperate');
    expect(find(line('co\u200Doperate'), 'cooperate')).toBe('cooperate');
  });

  test('each character still knows the glyph that drew it', () => {
    const glyphs = line('a\u00ADb');
    const found = new GlyphMatcher(glyphs).find('ab', 0, 0);
    expect(found?.drawn).toEqual(glyphs);
    expect(glyphs.map(({ text }) => text).join('')).toBe('a-b');
  });

  test('other text is not matched', () => {
    expect(find(line('dot\u00ADboom'), 'dotbang')).toBeUndefined();
  });
});
