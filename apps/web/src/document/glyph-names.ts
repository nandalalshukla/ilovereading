import type { Glyph } from './read-operators.ts';

/** Where a font draws a character: distances from its start and its baseline, in units of the type size. */
export type Ink = { left: number; right: number; bottom: number; top: number };
/** Null when the browser cannot say how this font draws the character. */
export type MeasureInk = (font: string, character: string) => Ink | null;

/**
 * The two symbol fonts of the American Mathematical Society, by code. Files often leave out the names
 * of their characters, and a "less than or equal" then reads as a 6. A dash stands for a code without
 * a certain character, and a letter for itself.
 */
const symbolsA = (
  '⊡ ⊞ ⊠ □ ■ · ◊ ⧫ ↻ ↺ ⇌ ⇋ ⊟ ⊩ ⊪ ⊨ ↠ ↞ ⇇ ⇉ ⇈ ⇊ ↾ ⇂ ↿ ⇃ ↣ ↢ ⇆ ⇄ ↰ ↱ ' +
  '⇝ ↭ ↫ ↬ ≗ ≿ ≳ ⪆ ⊸ ∴ ∵ ≑ ≜ ≾ ≲ ⪅ ⪕ ⪖ ⋞ ⋟ ≼ ≦ ⩽ ≶ ‵ - ≓ ≒ ≽ ≧ ⩾ ≷ ' +
  '⊏ ⊐ ⊳ ⊲ ⊵ ⊴ ★ ≬ ▼ ▶ ◀ - - △ ▲ ▽ ≖ ⋚ ⋛ ⪋ ⪌ ¥ ⇛ ⇚ ✓ ⊻ ⊼ ⩞ ∠ ∡ ∢ ∝ ' +
  '⌣ ⌢ ⋐ ⋑ ⋓ ⋒ ⋏ ⋎ ⋋ ⋌ ⫅ ⫆ ≏ ≎ ⋘ ⋙ ⌜ ⌝ ® Ⓢ ⋔ ∔ ∽ ⋍ ⌞ ⌟ ✠ ∁ ⊺ ⊚ ⊛ ⊝'
).split(' ');
const symbolsB = (
  '- - ≰ ≱ ≮ ≯ ⊀ ⊁ ≨ ≩ - - ⪇ ⪈ ⋠ ⋡ ⋨ ⋩ ⋦ ⋧ - - ⪵ ⪶ ⪹ ⪺ ⪉ ⪊ ≁ ≇ ╱ ╲ ' +
  '- - - - ⫋ ⫌ - - ⊊ ⊋ ⊈ ⊉ ∦ ∤ ∤ ∦ ⊬ ⊮ ⊭ ⊯ ⋭ ⋬ ⋪ ⋫ ↚ ↛ ⇍ ⇏ ⇎ ↮ ⋇ ∅ ' +
  '∄ A B C D E F G H I J K L M N O P Q R S T U V W X Y Z - - - - - Ⅎ ⅁ - - - - ℧ ð ≂ - - - - - - - ' +
  '- - - - - - - - - - - - - - - -'
).split(' ');

/**
 * The symbol font of TeX, by code. Its slash without a width strikes out the sign after it, and read
 * as the figure 6 it would turn "is not equal" into "is equal".
 */
const symbolsOfTex = (
  '− · × ∗ ÷ ⋄ ± ∓ ⊕ ⊖ ⊗ ⊘ ⊙ ◯ ◦ • ≍ ≡ ⊆ ⊇ ≤ ≥ ⪯ ⪰ ∼ ≈ ⊂ ⊃ ≪ ≫ ≺ ≻ ' +
  '← → ↑ ↓ ↔ ↗ ↘ ≃ ⇐ ⇒ ⇑ ⇓ ⇔ ↖ ↙ ∝ ′ ∞ ∈ ∋ △ ▽ \u0338 - ∀ ∃ ¬ ∅ ℜ ℑ ⊤ ⊥ ' +
  'ℵ A B C D E F G H I J K L M N O P Q R S T U V W X Y Z ∪ ∩ ⊎ ∧ ∨ ' +
  '⊢ ⊣ ⌊ ⌋ ⌈ ⌉ { } ⟨ ⟩ | ‖ ↕ ⇕ \\ ≀ √ ⨿ ∇ ∫ ⊔ ⊓ ⊑ ⊒ § † ‡ ¶ ♣ ♦ ♥ ♠'
).split(' ');

/** Fonts of pictures and formulas that keep signs under the codes of letters. */
const isPictorial = (name: string) => /MathematicalPi|MathPi|MathExt|MT.?Extra|UniversalPi|PI_chars|Wingdings|Webdings/i.test(name);

/** Acrobat can redraw the letters of a scan with fonts it numbers itself, in shapes and sizes of their own. */
export const isScanFont = (name: string | undefined) => name !== undefined && /^(?:[A-Z]{6}\+)?Fd\d{3,}$/.test(name);

const tablesByFont: [RegExp, readonly string[]][] = [[/^(?:MSAM\d|[tp]xsya)/i, symbolsA], [/^(?:MSBM\d|[tp]xsyb)/i, symbolsB]];

/** What a character surely looks like. Anything else drawn under its name is something else. */
const expected: [RegExp, (ink: Ink) => boolean][] = [
  [/^=$/, ({ bottom, top }) => top - bottom < 0.55],
  [/^[-−–—~]$/, ({ bottom, top }) => top - bottom < 0.4],
  [/^[.,]$/, ({ top }) => top < 0.35],
  [/^[:;]$/, ({ top }) => top > 0.3],
  [/^\?$/, ({ top }) => top > 0.55],
  [/^\/$/, ({ bottom, top }) => top - bottom > 0.6],
  // Figures of the old style reach below the line, but never these.
  [/^[01268]$/, ({ bottom }) => bottom > -0.12],
];

/** What the italic mathematics font of TeX draws under the codes of punctuation. */
const mathsItalic: Record<number, string> = { 0x2e: '▹', 0x2f: '◃', 0x3a: '.', 0x3b: ',', 0x3d: '/', 0x3f: '⋆' };

const near = (value: number, other: number, by: number) => Math.abs(value - other) < by;

/** Some of the same font under a name that says nothing. Code and shape together are enough to tell. */
function readMathsLetter(code: number, { left, right, bottom, top }: Ink) {
  if (code === 0x3d && near(top, 0.75, 0.06) && near(bottom, -0.25, 0.06) && near(right - left, 0.39, 0.08)) return '/';
  if (code === 0x3b && near(top, 0.11, 0.06) && near(bottom, -0.19, 0.06) && right - left < 0.25) return ',';
  if (code === 0x3a && near(top, 0.11, 0.06) && near(bottom, 0, 0.04) && right - left < 0.25) return '.';
  return null;
}

/**
 * Checks the names that a file gives its characters. A wrong name puts a clean but false character
 * into a sentence, so a name that contradicts the font or the drawing is replaced or marked.
 */
export class GlyphNames {
  readonly #nameOf: (font: string) => string | undefined;
  readonly #measure: MeasureInk;
  readonly #known = new Map<string, string | null>();

  constructor(nameOf: (font: string) => string | undefined, measure: MeasureInk) {
    this.#nameOf = nameOf;
    this.#measure = measure;
  }

  /** The text that the glyph stands for, or null when its name is wrong and nothing says what it is. */
  read(glyph: Glyph): string | null {
    const key = `${glyph.font} ${glyph.code} ${glyph.drawnAs} ${glyph.text}`;
    let text = this.#known.get(key);
    if (text === undefined) {
      text = this.#check(glyph);
      this.#known.set(key, text);
    }
    return text;
  }

  #check({ font, code, drawnAs, text }: Glyph) {
    if (!text.trim()) return text;
    const name = this.#nameOf(font) ?? '';
    // A file that names its characters gets them right, and those are never plain letters or control codes.
    const isRaw = /^[\0-\x7f]$/.test(text);
    const table = tablesByFont.find(([pattern]) => pattern.test(name))?.[1];
    if (table && isRaw) {
      const known = table[code] ?? '-';
      return known === '-' ? null : known;
    }
    // Only where the name is no more than the code. This font also has characters with true names.
    if (/^(?:CMB?SY\d|LMMathSymbols)/i.test(name) && isRaw && text.charCodeAt(0) === code) {
      const known = symbolsOfTex[code] ?? '-';
      return known === '-' ? null : known;
    }
    if (isPictorial(name) && /^[!-~]$/.test(text)) return null;
    if (isScanFont(name)) return text;
    const isAsExpected = expected.find(([pattern]) => pattern.test(text))?.[1];
    if (!isAsExpected) return text;
    const ink = this.#measure(font, drawnAs);
    if (!ink || isAsExpected(ink)) return text;
    return (/^(?:CMMI|LMMathItalic)/.test(name) && mathsItalic[code]) || readMathsLetter(code, ink);
  }
}

const probeSize = 200;

/** Measures characters with the fonts that PDF.js loaded into this page. */
export function measureInBrowser(): MeasureInk {
  if (typeof document === 'undefined') return () => null;
  const loaded = new Set([...document.fonts].filter(({ status }) => status === 'loaded').map(({ family }) => family.replace(/^["']|["']$/g, '')));
  const context = document.createElement('canvas').getContext('2d');
  return (font, character) => {
    // Without the font, the browser would measure another one.
    if (!context || !loaded.has(font) || !character) return null;
    context.font = `${probeSize}px "${font}"`;
    const { actualBoundingBoxLeft, actualBoundingBoxRight, actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText(character);
    const ink = {
      left: -actualBoundingBoxLeft / probeSize, right: actualBoundingBoxRight / probeSize,
      bottom: -actualBoundingBoxDescent / probeSize, top: actualBoundingBoxAscent / probeSize,
    };
    // An empty glyph says nothing about its name.
    return ink.right - ink.left > 0.01 && ink.top - ink.bottom > 0.01 ? ink : null;
  };
}
