import type { Glyph } from './read-operators.ts';

/** What stands for one character of text: the glyph that drew it, or nothing for a space. */
export type Drawn = Glyph | undefined;

/** PDF.js leaves these out of its text, although the hyphens among them can be drawn like any other. */
const isSkipped = ({ text }: Glyph) => /^\p{Cf}+$/u.test(text);
const isDrawnHyphen = ({ text, visible, from, to }: Glyph) => text === '\u00AD' && visible && (from[0] !== to[0] || from[1] !== to[1]);

const unspaced = (text: string) => text.normalize('NFKC').replace(/\s/g, '');

/** Points between the place of a text and that of its first glyph. They come from the same numbers. */
const tolerance = 0.6;

/**
 * Finds the glyphs that drew a text. PDF.js reads both from the same drawing commands, in the same
 * order, but only the glyphs say whether they can be seen and which code the file uses for them.
 */
export class GlyphMatcher {
  readonly #glyphs: readonly Glyph[];
  readonly #places = new Map<string, number[]>();
  #next = 0;

  constructor(glyphs: readonly Glyph[]) {
    this.#glyphs = glyphs;
    for (const [index, { from: [x, y] }] of glyphs.entries()) {
      const place = `${Math.round(x)} ${Math.round(y)}`;
      const known = this.#places.get(place);
      if (known) known.push(index);
      else this.#places.set(place, [index]);
    }
  }

  /**
   * The text that starts at the given point with the hyphens that PDF.js left out, and one entry for
   * each of its UTF-16 units. Null without a match.
   */
  find(text: string, x: number, y: number): { text: string; drawn: Drawn[] } | null {
    const near: number[] = [];
    for (const column of [-1, 0, 1]) {
      for (const row of [-1, 0, 1]) near.push(...this.#places.get(`${Math.round(x) + column} ${Math.round(y) + row}`) ?? []);
    }
    near.sort((a, b) => a - b);
    // The same words can be drawn twice in one place, so the next ones in the file come first.
    for (const start of [...near.filter((index) => index >= this.#next), ...near.filter((index) => index < this.#next)]) {
      const { from } = this.#glyphs[start]!;
      if (Math.abs(from[0] - x) > tolerance || Math.abs(from[1] - y) > tolerance) continue;
      const found = this.#spell(text, start);
      if (!found) continue;
      this.#next = found.end;
      for (const glyph of found.hyphens) glyph.text = '-';
      return { text: found.text, drawn: found.drawn };
    }
    return null;
  }

  #spell(text: string, start: number) {
    const drawn: Drawn[] = [];
    const hyphens: Glyph[] = [];
    let shown = '';
    const passSkipped = () => {
      for (let next = this.#glyphs[at]; next && isSkipped(next); next = this.#glyphs[at]) {
        at += 1;
        if (!isDrawnHyphen(next)) continue;
        hyphens.push(next);
        drawn.push(next);
        shown += '-';
      }
    };
    let at = start;
    let [glyph, rest]: [Drawn, string] = [undefined, ''];
    for (const character of text) {
      let wanted = unspaced(character);
      while (wanted) {
        while (!rest && at < this.#glyphs.length) {
          passSkipped();
          if (at >= this.#glyphs.length) break;
          glyph = this.#glyphs[at]!;
          rest = unspaced(glyph.text);
          at += 1;
        }
        const length = Math.min(wanted.length, rest.length);
        if (length === 0 || wanted.slice(0, length) !== rest.slice(0, length)) return null;
        wanted = wanted.slice(length);
        rest = rest.slice(length);
      }
      const own = unspaced(character) ? glyph : undefined;
      shown += character;
      for (let unit = 0; unit < character.length; unit += 1) drawn.push(own);
    }
    if (!rest) passSkipped();
    // PDF.js does not count the width of a hyphen it leaves out, and takes it for a space further on.
    if (hyphens.length > 0) {
      for (let index = drawn.length - 2; index > 0; index -= 1) {
        const [before, after] = [drawn[index - 1], drawn[index + 1]];
        if (shown[index] !== ' ' || !before || !after || Math.hypot(after.from[0] - before.to[0], after.from[1] - before.to[1]) > after.size * 0.12) continue;
        shown = shown.slice(0, index) + shown.slice(index + 1);
        drawn.splice(index, 1);
      }
    }
    return { text: shown, drawn, hyphens, end: at };
  }
}
