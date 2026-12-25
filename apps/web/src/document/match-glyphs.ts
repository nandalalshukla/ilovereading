import type { Glyph } from './read-operators.ts';

/** What stands for one character of text: the glyph that drew it, or nothing for a space. */
export type Drawn = Glyph | undefined;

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

  /** One entry for each UTF-16 unit of the text that starts at the given point, or null without a match. */
  find(text: string, x: number, y: number): Drawn[] | null {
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
      return found.drawn;
    }
    return null;
  }

  #spell(text: string, start: number) {
    const drawn: Drawn[] = [];
    let at = start;
    let [glyph, rest]: [Drawn, string] = [undefined, ''];
    for (const character of text) {
      let wanted = unspaced(character);
      while (wanted) {
        while (!rest && at < this.#glyphs.length) {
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
      for (let unit = 0; unit < character.length; unit += 1) drawn.push(own);
    }
    return { drawn, end: at };
  }
}
