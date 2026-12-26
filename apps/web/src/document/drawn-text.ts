import type { TextRun } from './model.ts';
import type { Drawn } from './match-glyphs.ts';
import type { Glyph, UserBox } from './read-operators.ts';

/** A run with the glyph behind each UTF-16 unit of its text, or null where they could not be matched. */
export type DrawnRun = { run: TextRun; drawn: Drawn[] | null };

const lettersIn = (runs: readonly DrawnRun[]) => runs.reduce((total, { run }) => total + run.text.replace(/\s/g, '').length, 0);

const mostly = ({ drawn }: DrawnRun, test: (glyph: Glyph) => boolean) => {
  const own = drawn?.filter((glyph) => glyph !== undefined) ?? [];
  return own.length > 0 && own.filter(test).length > own.length / 2;
};

/**
 * Parts what a reader sees on the page from text that the file only carries along, such as the
 * numbers and captions left outside the frame of an embedded figure. The invisible words of a scan
 * are kept, because they say what its picture shows.
 */
export function partUnseen(runs: readonly DrawnRun[], images: readonly UserBox[]): { seen: DrawnRun[]; unseen: DrawnRun[] } {
  const isClipped = (entry: DrawnRun) => mostly(entry, ({ clipped }) => clipped);
  const isUnpainted = (entry: DrawnRun) => mostly(entry, ({ visible, from: [x, y] }) =>
    !visible && !images.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1));
  const inside = runs.filter((entry) => !isClipped(entry));
  // When nothing at all shows, the reading of the file is in doubt and not the text.
  if (inside.length === 0) return { seen: [...runs], unseen: [] };
  const painted = inside.filter((entry) => !isUnpainted(entry));
  const seen = new Set(lettersIn(painted) > lettersIn(inside) / 2 ? painted : inside);
  return { seen: [...seen], unseen: runs.filter((entry) => !seen.has(entry)) };
}

/** Accents that fonts for mathematics and older programs draw apart from their letter. */
const accents: Record<string, string> = {
  '`': '\u0300', '´': '\u0301', 'ˆ': '\u0302', '˜': '\u0303', '¯': '\u0304', '˘': '\u0306', '˙': '\u0307', '¨': '\u0308',
  '˚': '\u030A', '˝': '\u030B', 'ˇ': '\u030C', '¸': '\u0327', '˛': '\u0328',
};
const combiningOf = (text: string) => accents[text] ?? (/^[\u0300-\u036f\u20d7]$/.test(text) ? text : undefined);

const strike = '\u0338';

const middle = ({ from, to }: Glyph) => (from[0] + to[0]) / 2;
const isLevel = ({ from, to }: Glyph) => Math.abs(from[1] - to[1]) < 0.01;

/**
 * Puts accents that are drawn over a letter into the text behind that letter. A mean and an estimate
 * differ only by such a mark. `uncertain` when a mark stands over no letter or over several.
 */
export function joinAccents(runs: readonly DrawnRun[], glyphs: readonly Glyph[]): { runs: DrawnRun[]; uncertain: boolean } {
  const marks = runs.flatMap(({ drawn }) => [...new Set(drawn)]).filter((glyph) => glyph !== undefined && isLevel(glyph) && combiningOf(glyph.text) !== undefined) as Glyph[];
  if (marks.length === 0) return { runs: [...runs], uncertain: false };
  const signs = glyphs.filter((glyph) => glyph.visible && !glyph.clipped && isLevel(glyph) && glyph.text.trim() !== '');
  const letters = glyphs.filter((glyph) => glyph.visible && !glyph.clipped && isLevel(glyph) &&
    /^[\p{L}\p{N}]\p{M}*$/u.test(glyph.text) && combiningOf(glyph.text) === undefined);
  const joined = runs.map((entry) => ({ ...entry }));
  const placeOf = (glyph: Glyph) => {
    for (const entry of joined) {
      const at = entry.drawn?.indexOf(glyph) ?? -1;
      if (at >= 0) return { entry, at };
    }
    return null;
  };
  const replace = ({ entry, at }: NonNullable<ReturnType<typeof placeOf>>, removed: number, added: string, glyph: Drawn) => {
    entry.run = { ...entry.run, text: entry.run.text.slice(0, at) + added + entry.run.text.slice(at + removed) };
    entry.drawn = [...entry.drawn!.slice(0, at), ...Array.from(added, () => glyph), ...entry.drawn!.slice(at + removed)];
  };

  let uncertain = false;
  for (const mark of marks) {
    const { size } = mark;
    const center = middle(mark);
    const close = letters.filter((letter) => {
      const above = mark.from[1] - letter.from[1];
      return above > -size * 0.1 && above < size * 0.75 && letter.size < size * 1.7 && letter.size > size * 0.6;
    });
    const under = close.filter((letter) => {
      // Some fonts let a mark without a width follow its letter.
      if (mark.to[0] === mark.from[0] && Math.abs(letter.to[0] - mark.from[0]) < size * 0.1) return true;
      return middle(letter) > mark.from[0] - size * 0.2 && middle(letter) < mark.to[0] + size * 0.2 &&
        center > letter.from[0] - size * 0.05 && center < letter.to[0] + size * 0.15;
    }).sort((a, b) => Math.abs(middle(a) - center) - Math.abs(middle(b) - center));
    // The slash through a sign, as in "not equal", starts where the sign does.
    const struck = mark.text === strike ? signs.find((sign) => sign.text !== strike &&
      Math.abs(sign.from[1] - mark.from[1]) < size * 0.05 && Math.abs(sign.from[0] - mark.from[0]) < size * 0.1) : undefined;
    const letter = mark.text === strike ? struck : under[0];
    const isWide = mark.to[0] - mark.from[0] > size * 0.9;
    const own = placeOf(mark);
    const target = letter && !isWide ? placeOf(letter) : null;
    if (!own || !target) {
      if (mark.text === strike) uncertain = true;
      // A mark with room of its own is a character like any other, such as the tilde of a web address.
      if (close.some((letter) => Math.min(letter.to[0], mark.to[0]) - Math.max(letter.from[0], mark.from[0]) > size * 0.1)) uncertain = true;
      continue;
    }
    // The file has it in the right place already.
    if (target.entry === own.entry && own.at === target.at + 1 && /^\p{M}$/u.test(mark.text)) continue;
    const combining = combiningOf(mark.text)!;
    replace(own, 1, '', undefined);
    // The way back to the letter can look like a space between words.
    const before = own.entry.drawn![own.at - 2];
    if (/\s/.test(own.entry.run.text[own.at - 1] ?? '') && before && letter!.from[0] - before.to[0] < size * 0.15) {
      replace({ entry: own.entry, at: own.at - 1 }, 1, '', undefined);
    }
    const { entry, at } = placeOf(letter!)!;
    // Fonts have an i and a j without a dot to put marks on.
    const dotted = { 'ı': 'i', 'ȷ': 'j' }[letter!.text];
    if (dotted) {
      replace({ entry, at }, 1, dotted, letter);
      letter!.text = dotted;
    }
    replace({ entry, at: at + 1 }, 0, combining, letter);
    letter!.text += combining;
    mark.text = '';
  }
  return { runs: joined.filter(({ run }) => run.text.trim() !== ''), uncertain };
}
