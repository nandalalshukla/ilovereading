import type { TextRun } from './model.ts';
import type { Glyph, Look, Shape, UserBox } from './read-operators.ts';

/** Quarter turns between the page's left-to-right direction and the text's. */
type Direction = 0 | 1 | 2 | 3;
/** A box seen along the text: `from`–`to` in reading direction, `low`–`high` across it. */
type Extent = { from: number; to: number; low: number; high: number };
type PlacedGlyph = Extent & { text: string; size: number; visible: boolean; direction: Direction };
type PlacedShape = Extent & { shape: Shape };

const largestMark = 26;
const maxSmallShapes = 1_500;
const maxMarks = 300;
const maxOverlined = 4;
const combiningOverline = '\u0305';

const unspaced = (text: string) => text.normalize('NFKC').replace(/\s/g, '');

function toExtent([x0, y0, x1, y1]: UserBox, direction: Direction): Extent {
  if (direction === 0) return { from: x0, to: x1, low: y0, high: y1 };
  if (direction === 1) return { from: y0, to: y1, low: -x1, high: -x0 };
  if (direction === 2) return { from: -x1, to: -x0, low: -y1, high: -y0 };
  return { from: -y1, to: -y0, low: x0, high: x1 };
}

/** Null for slanted text and glyphs without a width, which cannot be matched with a run. */
function placeGlyph({ text, from, to, size, visible }: Glyph): PlacedGlyph | null {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  if (Math.min(Math.abs(dx), Math.abs(dy)) > Math.max(Math.abs(dx), Math.abs(dy)) * 0.05 || (dx === 0 && dy === 0)) return null;
  const direction: Direction = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 0 : 2) : (dy > 0 ? 1 : 3);
  const box: UserBox = [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.max(from[0], to[0]), Math.max(from[1], to[1])];
  const { from: start, to: end, low } = toExtent(box, direction);
  return { from: start, to: end, low, high: low, text: unspaced(text), size, visible, direction };
}

const middle = ({ from, to }: Extent) => (from + to) / 2;

type RunExtent = Extent & { run: TextRun; size: number };

/** Works on one page. User space is the crop box with y pointing up. */
export class LineMarks {
  readonly #crop: UserBox;
  readonly #glyphs: PlacedGlyph[];
  readonly #direction: Direction;
  #runs: RunExtent[];
  readonly #used = new Set<Shape>();
  /** A line crosses text, and which characters it crosses is not certain. */
  uncertain = false;

  constructor(runs: readonly TextRun[], glyphs: readonly Glyph[], crop: UserBox) {
    this.#crop = crop;
    const placed = glyphs.flatMap((glyph) => placeGlyph(glyph) ?? []).filter(({ text }) => text !== '');
    const counts = [0, 0, 0, 0];
    for (const { direction } of placed) counts[direction]! += 1;
    this.#direction = counts.indexOf(Math.max(...counts)) as Direction;
    this.#glyphs = placed.filter(({ direction }) => direction === this.#direction);
    this.#runs = runs.map((run) => this.#extentOf(run));
  }

  get runs() {
    return this.#runs.map(({ run }) => run);
  }

  /** Shapes that belong to a line of text and must not be grouped into a drawing. */
  get used(): ReadonlySet<Shape> {
    return this.#used;
  }

  #extentOf(run: TextRun): RunExtent {
    const [x0, y0, x1, y1] = this.#crop;
    const [left, top, right, bottom] = run.bbox;
    const box: UserBox = [
      x0 + left * (x1 - x0), y1 - bottom * (y1 - y0), x0 + right * (x1 - x0), y1 - top * (y1 - y0),
    ];
    return { ...toExtent(box, this.#direction), run, size: run.fontSize * (y1 - y0) };
  }

  /** The run's glyphs in order, or null when they do not spell its text. */
  #glyphsOf(run: RunExtent): PlacedGlyph[] | null {
    const inside = this.#glyphs.filter((glyph) => middle(glyph) > run.from - 0.5 && middle(glyph) < run.to + 0.5 &&
      glyph.low > run.low - 0.5 && glyph.low < run.high && Math.abs(glyph.size - run.size) < run.size * 0.1);
    inside.sort((a, b) => a.from - b.from);
    return inside.map(({ text }) => text).join('') === unspaced(run.run.text) ? inside : null;
  }

  /** Cuts a run in front of the glyphs at the given positions. */
  #split(run: RunExtent, glyphs: readonly PlacedGlyph[], cuts: readonly number[], struckPart?: number) {
    // Where each glyph's text starts in the run, which has spaces the glyphs may lack.
    const offsets: number[] = [];
    for (const { index, 0: character } of run.run.text.matchAll(/\S/gu)) {
      for (let unit = 0; unit < unspaced(character).length; unit += 1) offsets.push(index);
    }
    const starts: (number | undefined)[] = [];
    let units = 0;
    for (const { text } of glyphs) {
      starts.push(offsets[units]);
      units += text.length;
    }
    const edges = [0, ...cuts, glyphs.length];
    const parts = edges.slice(1).flatMap((end, part) => {
      const own = glyphs.slice(edges[part], end);
      if (own.length === 0) return [];
      const text = run.run.text.slice(part === 0 ? 0 : starts[edges[part]!], starts[end]);
      const struck = part === struckPart;
      return [this.#extentOf({
        ...run.run, text: struck ? text.trimEnd() : text, ...(struck ? { struck: true as const } : {}),
        bbox: this.#toCanonical({ ...run, from: own[0]!.from, to: own.at(-1)!.to }),
      })];
    });
    this.#runs = this.#runs.flatMap((other) => other === run ? parts : [other]);
  }

  #toCanonical({ from, to, low, high }: Extent): TextRun['bbox'] {
    const box: UserBox = this.#direction === 0 ? [from, low, to, high]
      : this.#direction === 1 ? [-high, from, -low, to]
        : this.#direction === 2 ? [-to, -high, -from, -low]
          : [low, -to, high, -from];
    const [x0, y0, x1, y1] = this.#crop;
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    return [
      clamp((box[0] - x0) / (x1 - x0)), clamp((y1 - box[3]) / (y1 - y0)),
      clamp((box[2] - x0) / (x1 - x0)), clamp((y1 - box[1]) / (y1 - y0)),
    ];
  }

  /** Marks text with a line through its middle. An underline or a table rule lies elsewhere. */
  strikeThrough(vectors: readonly Shape[]) {
    for (const shape of vectors) {
      const rule = toExtent(shape.box, this.#direction);
      const height = rule.high - rule.low;
      const length = rule.to - rule.from;
      if (height > 3 || length < height * 2 || length < 2) continue;
      const level = (rule.low + rule.high) / 2;
      const crossed = this.#glyphs.filter(({ from, to, low, size, visible }) => visible && height < size * 0.16 &&
        (from + to) / 2 > rule.from - 0.1 && (from + to) / 2 < rule.to + 0.1 &&
        level - low > size * 0.13 && level - low < size * 0.5);
      if (crossed.length === 0) continue;
      const size = crossed[0]!.size;
      const start = Math.min(...crossed.map(({ from }) => from));
      const end = Math.max(...crossed.map(({ to }) => to));
      const excess = Math.max(start - rule.from, rule.to - end);
      // A grid line or a blank to write on passes through and goes on.
      if (excess > size * 0.6 && length > (end - start) * 3) continue;
      this.#used.add(shape);
      if (excess > size * 0.6) {
        this.uncertain = true;
        continue;
      }
      const wanted = new Set(crossed);
      for (const run of [...this.#runs]) {
        if (run.to < start || run.from > end || run.low > level || run.high < level) continue;
        const glyphs = this.#glyphsOf(run);
        const first = glyphs?.findIndex((glyph) => wanted.has(glyph)) ?? -1;
        if (!glyphs || first < 0) continue;
        const count = glyphs.filter((glyph) => wanted.has(glyph)).length;
        for (const glyph of glyphs) wanted.delete(glyph);
        this.#split(run, glyphs, [first, first + count], 1);
      }
      if (wanted.size > 0) this.uncertain = true;
    }
  }

  /** Whether the line of a glyph goes on right outside the bar. A numerator is no longer than its bar. */
  #goesOnBeside({ low, size }: PlacedGlyph, { from, to }: Extent) {
    return this.#glyphs.some((other) => other.visible && Math.abs(other.low - low) < size * 0.05 && Math.abs(other.size - size) < size * 0.1 &&
      (middle(other) < from ? from - other.to < size * 0.7 : middle(other) > to && other.from - to < size * 0.7));
  }

  /** Parts the sentence that follows a root from what stands under its bar, so the root can be shown whole. */
  #cutAfter(rule: Extent, below: readonly PlacedGlyph[]) {
    for (const run of [...this.#runs]) {
      if (run.from > rule.to || run.to < rule.to) continue;
      const glyphs = this.#glyphsOf(run);
      if (!glyphs?.some((glyph) => below.includes(glyph))) continue;
      const cut = glyphs.findIndex((glyph) => middle(glyph) > rule.to + 0.3);
      if (cut > 0) this.#split(run, glyphs, [cut]);
    }
  }

  /** Writes a short bar over a few letters into the text, because the letters mean something else without it. */
  overline(vectors: readonly Shape[]) {
    for (const shape of vectors) {
      if (this.#used.has(shape)) continue;
      const rule = toExtent(shape.box, this.#direction);
      const length = rule.to - rule.from;
      if (rule.high - rule.low > 1.5 || length < 2 || length > 40) continue;
      const level = (rule.low + rule.high) / 2;
      const near = this.#glyphs.filter((glyph) => glyph.visible && middle(glyph) > rule.from - 0.3 && middle(glyph) < rule.to + 0.3 &&
        Math.abs(level - glyph.low) < glyph.size * 1.3);
      const below = near.filter(({ low, size }) => level - low > size * 0.5 && level - low < size * 1.15);
      // What stands on the bar makes it a fraction or an underline, but not the line of text above it.
      const above = near.filter(({ low }) => low > level);
      const isUnderline = Math.abs(Math.min(...above.map(({ from }) => from)) - rule.from) < 0.5 && Math.abs(Math.max(...above.map(({ to }) => to)) - rule.to) < 0.5;
      const isOverLetters = !isUnderline && below.every(({ low, size }) => level - low < size * 0.9);
      const standsOn = near.filter((glyph) => glyph.low > level - glyph.size * 0.1 && glyph.low < level + glyph.size * 0.6 &&
        !(glyph.low > level + glyph.size * 0.25 && isOverLetters && this.#goesOnBeside(glyph, rule)));
      if (below.length === 0) continue;
      const { size } = below[0]!;
      const isRoot = this.#glyphs.some(({ text, to, low }) => text === '√' && Math.abs(to - rule.from) < size * 0.4 && Math.abs(level - low) < size * 1.5);
      if (isRoot) {
        this.#cutAfter(rule, below);
        continue;
      }
      if (below.length > maxOverlined || standsOn.length > 0) continue;
      if (Math.abs(Math.min(...below.map(({ from }) => from)) - rule.from) > size * 0.35 ||
        Math.abs(Math.max(...below.map(({ to }) => to)) - rule.to) > size * 0.35) continue;
      this.#used.add(shape);
      const wanted = new Set(below);
      this.#runs = this.#runs.map((entry) => {
        if (entry.low > below[0]!.low + size || entry.high < below[0]!.low) return entry;
        const glyphs = entry.to < rule.from || entry.from > rule.to ? null : this.#glyphsOf(entry);
        if (!glyphs?.some((glyph) => wanted.has(glyph))) return entry;
        // One flag for each plain character, because one character of the run may stand for several.
        const isBelow = glyphs.flatMap((glyph) => {
          const isWanted = wanted.delete(glyph);
          const flags = Array.from({ length: glyph.text.length }, () => isWanted);
          // The next bar over this run must find its glyphs again.
          if (isWanted) glyph.text += combiningOverline;
          return flags;
        });
        let at = 0;
        const text = entry.run.text.replace(/\S/gu, (letter) => {
          const own = isBelow.slice(at, at += unspaced(letter).length);
          return own.includes(true) ? letter + combiningOverline : letter;
        });
        return { ...entry, run: { ...entry.run, text } };
      });
      if (wanted.size > 0) this.uncertain = true;
    }
  }

  /** Bullets, tick boxes and icons next to or between words, numbered by how they look. */
  findMarks(images: readonly Shape[], vectors: readonly Shape[]) {
    const place = (shape: Shape): PlacedShape => ({ ...toExtent(shape.box, this.#direction), shape });
    const sideOf = ({ from, to, low, high }: Extent) => Math.max(to - from, high - low);
    const small: PlacedShape[] = [];
    const large: PlacedShape[] = [];
    for (const shape of [...vectors, ...images]) {
      if (this.#used.has(shape)) continue;
      const placed = place(shape);
      (sideOf(placed) <= largestMark ? small : large).push(placed);
    }
    if (small.length === 0 || small.length > maxSmallShapes) return [];
    // Fraction bars and underlines are rules, which reconstruction reads together with the text.
    const isRule = ({ from, to, low, high }: Extent) => high - low <= 1.5 && to - from >= (high - low) * 3;
    const groups = groupTouching(small).filter((group) => sideOf(group) <= largestMark && !isRule(group));
    if (groups.length > maxMarks) return [];

    const looks: ShapeGroup[] = [];
    const marks: { kind: 'image' | 'vector'; bbox: TextRun['bbox']; mark: number }[] = [];
    const isImage = new Set(images);
    for (const group of groups) {
      if (large.some((other) => belongsTo(group, other))) continue;
      const beside = this.#runs.find((run) => isBeside(group, run));
      if (!beside) continue;
      // A letter in a circle or on a coloured square is text with a background.
      const line = this.#glyphs.filter(({ low, high }) => high > group.low - beside.size && low < group.high);
      if (line.some((glyph) => middle(glyph) > group.from && middle(glyph) < group.to &&
        glyph.low + glyph.size * 0.3 > group.low && glyph.low + glyph.size * 0.3 < group.high)) continue;
      if (middle(group) > beside.from && middle(group) < beside.to) {
        const glyphs = this.#glyphsOf(beside);
        if (glyphs) this.#split(beside, glyphs, [glyphs.filter((glyph) => middle(glyph) < middle(group)).length]);
      }
      let mark = looks.findIndex((known) => looksLike(known, group));
      if (mark < 0) mark = looks.push(group) - 1;
      marks.push({ kind: group.members.every(({ shape }) => isImage.has(shape)) ? 'image' : 'vector', bbox: this.#toCanonical(group), mark });
      for (const { shape } of group.members) this.#used.add(shape);
    }
    return marks;
  }
}

type ShapeGroup = Extent & { members: PlacedShape[] };

function gapBetween(a: Extent, b: Extent) {
  return Math.max(a.from - b.to, b.from - a.to, a.low - b.high, b.low - a.high);
}

function groupTouching(shapes: readonly PlacedShape[]): ShapeGroup[] {
  const groups: ShapeGroup[] = [];
  for (const shape of shapes) {
    const touching = groups.filter((group) => gapBetween(group, shape) <= 0.75);
    const merged: ShapeGroup = { ...shape, members: [shape] };
    for (const group of touching) {
      merged.from = Math.min(merged.from, group.from);
      merged.to = Math.max(merged.to, group.to);
      merged.low = Math.min(merged.low, group.low);
      merged.high = Math.max(merged.high, group.high);
      merged.members = [...group.members, ...merged.members];
      groups.splice(groups.indexOf(group), 1);
    }
    groups.push(merged);
  }
  for (const group of groups) group.members.sort((a, b) => a.shape.order - b.shape.order);
  return groups;
}

/** Whether a small shape is part of a larger drawing, such as a tick on an axis or a bar in a chart. */
function belongsTo(group: ShapeGroup, other: PlacedShape) {
  const inside = other.from <= group.from && other.to >= group.to && other.low <= group.low && other.high >= group.high;
  if (inside) return false;
  const gap = gapBetween(group, other);
  const isRule = Math.min(other.to - other.from, other.high - other.low) <= 4;
  return gap <= (isRule ? 0.75 : 14);
}

function isBeside(group: ShapeGroup, { from, to, low, high, size }: RunExtent) {
  const level = (group.low + group.high) / 2;
  const side = Math.max(group.to - group.from, group.high - group.low);
  if (level < low || level > high || side > size * 1.7 || side < size * 0.22) return false;
  const before = from - group.to;
  const after = group.from - to;
  return (before > -size * 0.3 && before < size * 2.5) || (after > -size * 0.3 && after < size * 1.2) ||
    (middle(group) > from && middle(group) < to);
}

function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const [left, right] = [a, b].map(({ buffer, byteOffset, byteLength }) => new Uint8Array(buffer, byteOffset, byteLength));
    return left!.length === right!.length && left!.every((value, index) => value === right![index]);
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [left, right] = [a, b] as { width?: unknown; height?: unknown; data?: unknown }[];
  return left!.data !== undefined && left!.width === right!.width && left!.height === right!.height && sameData(left!.data, right!.data);
}

function sameLook(a: Look, b: Look) {
  if (a.style !== b.style || !sameData(a.data, b.data) || a.path?.length !== b.path?.length) return false;
  return !a.path || a.path.every((value, index) => Math.abs(value - b.path![index]!) < 0.06);
}

/** Rounding in the file moves identical marks by a fraction of a point. */
function looksLike(a: ShapeGroup, b: ShapeGroup) {
  return a.members.length === b.members.length && a.members.every((member, index) => {
    const other = b.members[index]!;
    return sameLook(member.shape.look, other.shape.look) && Math.abs((member.from - a.from) - (other.from - b.from)) < 0.6 &&
      Math.abs((member.low - a.low) - (other.low - b.low)) < 0.6 &&
      Math.abs((member.to - member.from) - (other.to - other.from)) < 0.6 &&
      Math.abs((member.high - member.low) - (other.high - other.low)) < 0.6;
  });
}
