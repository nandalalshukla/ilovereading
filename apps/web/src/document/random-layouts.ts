// Test support: seeded page layouts whose reading order is known, without any PDF.
import type { GraphicRegion, NormBox, SourcePage, TextRun } from './model.ts';

export type LayoutKind = keyof typeof kinds;
export type RandomLayout = {
  kind: LayoutKind;
  page: SourcePage;
  /** Every order that a reader would accept, as the text blocks in sequence. */
  orders: string[][];
};

type Random = () => number;
type Style = { size: number; bold?: boolean };
type Placed = { run: TextRun; group: number };

const width = 595;
const height = 842;

function randomFrom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = state + 0x6d2b79f5 >>> 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

const narrow = new Set('ijlt.,;:\'!|()[]fI ');
const wide = new Set('mwMW');
const lengthOf = (text: string, size: number) => [...text].reduce((total, letter) =>
  total + (narrow.has(letter) ? 0.28 : wide.has(letter) ? 0.8 : /[A-Z]/.test(letter) ? 0.66 : 0.5), 0) * size;

const subjects = 'The ferry company|A retired surveyor|Nobody in the valley|Our neighbour|The committee|Her youngest brother|Most of the orchard|The night train|A small museum|Every second visitor|The harbour master|One of the clerks|Their old teacher|Water|Two of the pilots|No engineer'.split('|');
const verbs = 'published a careful account of|could not explain|quietly repaired|had already forgotten|argued for hours about|refused to pay for|walked slowly towards|kept a drawing of|measured|was surprised by|made copies of|never mentioned'.split('|');
const objects = 'the flooded bridge|a set of brass instruments|the missing inventory|the winter timetable|a box of unlabelled photographs|the quarrel over the boundary|the new irrigation channel|two damaged windows|the price of firewood|granite|the road to the reservoir'.split('|');
const reasons = 'because the records were incomplete|although the weather had improved|before the inspectors arrived in October|while the others waited downstairs|as the newspaper had predicted|without asking for permission|and this caused some irritation|until the lamps were lit|which seemed reasonable at the time|for reasons that were never written down'.split('|');
const nouns = 'Bridge|Harbour|Lamp|Granite|Orchard|Ferry|Timetable|Surveyor|Market|Reservoir|Window|Inventory|Clerk|Museum|Valley|October|Boundary|Channel|Engine|Village|Quarry|Station|Letter|Garden|Pilot|River|Winter|Paper|Anchor|Beacon|Cabin|Dock'.split('|');
const foreign = 'la compagnie du bac|le vieux pont|sans demander|les fenêtres|a publié|le prix du bois|une boîte de photographies|personne dans la vallée|a refusé de payer|avant octobre|le musée|très lentement|la route du réservoir|les instruments'.split('|');

class Sheet {
  readonly random: Random;
  readonly placed: Placed[] = [];
  readonly order: string[] = [];
  /** Lines are stretched to the right margin, and every word is a run of its own. */
  justified: boolean;
  inWords: boolean;
  readonly graphics: GraphicRegion[] = [];
  /** Printed areas of a scan that hold no words. Set once the page is one. */
  ink: NormBox[] | undefined;
  /** How much wider the space after a full stop is than the others. */
  #sentenceSpace = 1;
  #group = 0;

  constructor(random: Random) {
    this.random = random;
    this.justified = random() < 0.25;
    this.inWords = this.justified || random() < 0.15;
  }

  /** From here on the page is a scan of an old book, read word by word. */
  scan() {
    this.justified = true;
    this.inWords = true;
    this.ink = [];
    this.#sentenceSpace = this.between(2, 6);
    this.graphics.push({ kind: 'image', bbox: [0, 0, 1, 1] });
  }

  box(x0: number, y0: number, x1: number, y1: number): NormBox { return [x0 / width, y0 / height, x1 / width, y1 / height]; }
  draw(x0: number, y0: number, x1: number, y1: number) { this.graphics.push({ kind: 'vector', bbox: this.box(x0, y0, x1, y1) }); }

  pick<T>(items: readonly T[]) { return items[Math.floor(this.random() * items.length)]!; }
  between(from: number, to: number) { return from + this.random() * (to - from); }
  whole(from: number, to: number) { return Math.floor(this.between(from, to + 1)); }

  sentence() {
    return `${this.pick(subjects)} ${this.pick(verbs)} ${this.pick(objects)}${this.random() < 0.7 ? ` ${this.pick(reasons)}` : ''}.`;
  }
  paragraph(from: number, to: number) { return Array.from({ length: this.whole(from, to) }, () => this.sentence()).join(' '); }
  phrase(words: number) { return Array.from({ length: words }, () => this.pick(nouns)).join(' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase()); }
  /** Different names in alphabetical order. */
  names(count: number) { return [...nouns].sort(() => this.random() - 0.5).slice(0, count).sort(); }

  wrap(text: string, size: number, room: number, indent = 0) {
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      const longer = line ? `${line} ${word}` : word;
      if (line && lengthOf(longer, size) > room - (lines.length === 0 ? indent : 0)) {
        lines.push(line);
        line = word;
      } else line = longer;
    }
    return [...lines, line];
  }

  put(text: string, x: number, y: number, { size, bold }: Style, stretchTo?: number) {
    const words = this.inWords ? text.split(' ') : [text];
    const spare = stretchTo === undefined || !this.justified ? 0 : Math.max(0, stretchTo - x - lengthOf(text, size));
    const weightOf = (word: string) => word.endsWith('.') ? this.#sentenceSpace : 1;
    const share = spare / Math.max(1, words.slice(0, -1).reduce((total, word) => total + weightOf(word), 0));
    let left = x;
    for (const word of words) {
      const right = left + lengthOf(word, size);
      this.placed.push({
        group: this.#group,
        run: {
          text: word, origin: 'digital', fontSize: size / height, fontName: 'Test', ...(bold ? { bold } : {}),
          bbox: [left / width, y / height, right / width, (y + size) / height],
        },
      });
      left = right + lengthOf(' ', size) + share * weightOf(word);
    }
  }

  /** Sets text into a column and returns the height it took. */
  set(text: string, x: number, y: number, room: number, style: Style, leading: number, indent = 0) {
    const lines = this.wrap(text, style.size, room, indent);
    lines.forEach((line, index) =>
      this.put(line, x + (index === 0 ? indent : 0), y + index * style.size * leading, style, index < lines.length - 1 ? x + room : undefined));
    this.#group += 1;
    return lines.length * style.size * leading;
  }

  /** The order in which the file draws its text is usually, but not always, the reading order. */
  finish(): SourcePage {
    const rest = { pageIndex: 0, width, height, graphics: this.graphics, warnings: [] };
    if (this.ink) return { ...rest, runs: this.placed.map(({ run }) => this.#recognize(run)), unreadInk: this.ink };
    const draw = this.random();
    const groups = new Map<number, number>();
    const placed = draw < 0.7 ? this.placed
      : draw < 0.85 ? [...this.placed].sort((a, b) => a.run.bbox[1] - b.run.bbox[1] || a.run.bbox[0] - b.run.bbox[0])
        : this.placed.map((entry) => {
          if (!groups.has(entry.group)) groups.set(entry.group, this.random());
          return { entry, key: groups.get(entry.group)! };
        }).sort((a, b) => a.key - b.key).map(({ entry }) => entry);
    return { ...rest, runs: placed.map(({ run }) => run) };
  }

  /** The box of a recognized word depends on its letters, and lies a little higher or lower. */
  #recognize({ text, bbox: [left, top, right, bottom] }: TextRun): TextRun {
    const size = bottom - top;
    const shift = this.between(-0.06, 0.06) * size;
    const upper = top + size * (/[A-Z\dbdfhklt]/.test(text) ? 0.1 : 0.32) + shift;
    const lower = bottom - size * (/[gjpqy,;]/.test(text) ? 0 : 0.22) + shift;
    return { text, origin: 'ocr', confidence: Math.round(this.between(84, 97)), fontSize: (lower - upper) * this.between(0.95, 1.2), bbox: [left, upper, right, lower] };
  }
}

type Flow = { text: string; bold?: boolean; after: number; indent?: number; hanging?: number };

/** Pours blocks into columns from top to bottom, breaking them where a column ends. */
function pour(sheet: Sheet, flow: readonly Flow[], columns: readonly { x: number; room: number }[], top: number, bottom: number, size: number, leading: number) {
  let column = 0;
  let y = top;
  const lineHeight = size * leading;
  for (const { text, bold, after, indent = 0, hanging = 0 } of flow) {
    const { room } = columns[Math.min(column, columns.length - 1)]!;
    const lines = sheet.wrap(text, size, room - hanging, indent);
    const used: string[] = [];
    for (const [index, line] of lines.entries()) {
      if (y + lineHeight > bottom) {
        column += 1;
        y = top;
      }
      if (column >= columns.length) break;
      const left = columns[column]!.x;
      sheet.put(line, left + (index === 0 ? indent : hanging), y, { size, ...(bold ? { bold } : {}) }, index < lines.length - 1 ? left + room : undefined);
      used.push(line);
      y += lineHeight;
    }
    if (used.length > 0) sheet.order.push(used.join(' '));
    if (column >= columns.length) return;
    y += after;
  }
}

function columnsOf(sheet: Sheet, count: number) {
  const margin = sheet.between(45, 75);
  const gutter = sheet.between(count > 2 ? 12 : 14, 34);
  const room = (width - 2 * margin - gutter * (count - 1)) / count;
  return Array.from({ length: count }, (_, index) => ({ x: margin + index * (room + gutter), room }));
}

function heading(sheet: Sheet, x: number, y: number, size: number) {
  const text = sheet.phrase(sheet.whole(1, 3));
  sheet.put(text, x, y, { size, bold: true });
  sheet.order.push(text);
  return y + size * 2;
}

function proseColumns(sheet: Sheet, count: number, sentences: readonly [number, number]) {
  const columns = columnsOf(sheet, count);
  const size = sheet.between(8, 11.5);
  const leading = sheet.between(1.18, 1.5);
  const spaced = sheet.random() < 0.6;
  let top = sheet.between(50, 90);
  if (sheet.random() < 0.7) top = heading(sheet, columns[0]!.x, top, size * 1.8);
  if (sheet.random() < 0.3) {
    const text = sheet.paragraph(2, 3);
    top += sheet.set(text, columns[0]!.x, top, width - 2 * columns[0]!.x, { size }, leading) + size;
    sheet.order.push(text);
  }
  const bottom = sheet.random() < 0.4 ? sheet.between(top + 120, 500) : sheet.between(600, 780);
  const after = spaced ? sheet.pick([0.4, 0.6, 0.8, 1]) * size * leading : 0;
  const headings = sheet.random() < 0.5;
  const flow = Array.from({ length: 90 }, (_, index): Flow => headings && index % 4 === 0
    ? { text: sheet.phrase(2), bold: true, after: size * 0.4 }
    : { text: sheet.paragraph(...sentences), after, indent: spaced ? 0 : size * 1.4 });
  pour(sheet, flow, columns, top, bottom, size, leading);
}

type Cell = string | readonly string[];

/** Rows that belong together from left to right, each as tall as its tallest cell. */
function rowsAcross(sheet: Sheet, rows: readonly (readonly [Cell, Cell])[], lefts: readonly [number, number], rooms: readonly [number, number], top: number, size: number, leading: number, gap: number, boldFirst = false) {
  let y = top;
  for (const cells of rows) {
    const heights = cells.map((cell, side) => {
      let used = 0;
      for (const text of typeof cell === 'string' ? [cell] : cell) {
        used += sheet.set(text, lefts[side]!, y + used, rooms[side]!, { size, ...(boldFirst && side === 0 ? { bold: true } : {}) }, leading);
        sheet.order.push(text);
      }
      return used;
    });
    y += Math.max(...heights) + gap;
  }
  return y;
}

function twoCells(sheet: Sheet, share: number) {
  const margin = sheet.between(50, 80);
  const gutter = sheet.between(14, 34);
  const room = width - 2 * margin - gutter;
  return { lefts: [margin, margin + room * share + gutter] as const, rooms: [room * share, room * (1 - share)] as const };
}

/** Lines that a page of ordinary text has above or below something special. */
function around(sheet: Sheet, x: number, y: number, size: number, leading: number) {
  const text = sheet.paragraph(2, 4);
  sheet.order.push(text);
  return y + sheet.set(text, x, y, width - 2 * x, { size }, leading) + size * 1.4;
}

const kinds = {
  twoColumns(sheet: Sheet) { proseColumns(sheet, 2, [2, 5]); },
  twoColumnsOfShortParagraphs(sheet: Sheet) { proseColumns(sheet, 2, [1, 2]); },
  threeColumns(sheet: Sheet) { proseColumns(sheet, 3, [2, 4]); },
  threeColumnsOfShortParagraphs(sheet: Sheet) { proseColumns(sheet, 3, [1, 2]); },

  oneColumn(sheet: Sheet) {
    const size = sheet.between(9, 12.5);
    const x = sheet.between(50, 100);
    const flow = Array.from({ length: 40 }, () => ({ text: sheet.paragraph(2, 6), after: size * 0.6 }));
    pour(sheet, flow, [{ x, room: width - 2 * x }], heading(sheet, x, 70, size * 1.7), 780, size, 1.35);
  },

  /** 1 to 7 in the left column, 8 to 14 in the right one. */
  questionsDown(sheet: Sheet) {
    const columns = columnsOf(sheet, 2);
    const size = sheet.between(9, 11.5);
    const leading = sheet.between(1.2, 1.45);
    const top = heading(sheet, columns[0]!.x, 70, size * 1.6);
    const first = sheet.whole(1, 30);
    const count = sheet.whole(6, 24);
    const form = sheet.pick(['.', ')', ']']);
    const hanging = sheet.random() < 0.5 ? size * 1.6 : 0;
    const items = Array.from({ length: count }, (_, index) => `${form === ']' ? '[' : ''}${first + index}${form} ${sheet.random() < 0.4 ? sheet.phrase(3) : sheet.sentence()}`);
    const gap = sheet.pick([0, 0.5, 1]) * size * leading;
    const half = Math.ceil(count / 2);
    for (const [side, own] of [items.slice(0, half), items.slice(half)].entries()) {
      pour(sheet, own.map((text) => ({ text, after: gap, hanging })), [columns[side]!], top, 800, size, leading);
    }
  },

  /** 1 beside 2, 3 beside 4. */
  questionsAcross(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, 0.5);
    const size = sheet.between(9, 11.5);
    const leading = sheet.between(1.2, 1.45);
    const top = heading(sheet, lefts[0], 70, size * 1.6);
    const rows = Array.from({ length: sheet.whole(2, 7) }, (_, row) => [0, 1].map((side) =>
      `${row * 2 + side + 1}. ${sheet.random() < 0.3 ? sheet.phrase(3) : sheet.paragraph(1, 2)}`) as [string, string]);
    rowsAcross(sheet, rows, lefts, rooms, top, size, leading, size * sheet.between(0.6, 1.6));
  },

  /** A list of names set in two or three columns, alphabetical from top to bottom. */
  shortItemsDown(sheet: Sheet) {
    const columns = columnsOf(sheet, sheet.whole(2, 3));
    const size = sheet.between(9, 11.5);
    let top = heading(sheet, columns[0]!.x, 70, size * 1.6);
    if (sheet.random() < 0.6) top = around(sheet, columns[0]!.x, top, size, 1.3);
    const perColumn = sheet.whole(3, 9);
    const items = sheet.names(Math.min(nouns.length, perColumn * columns.length)).map((name) => `${name} ${sheet.pick(nouns)}`);
    const leading = sheet.between(1.25, 1.8);
    columns.forEach((column, index) => {
      const own = items.slice(index * perColumn, (index + 1) * perColumn);
      if (own.length > 0) pour(sheet, own.map((text) => ({ text, after: 0 })), [column], top, 800, size, leading);
    });
    if (sheet.random() < 0.6) around(sheet, columns[0]!.x, top + (perColumn + 1) * size * leading, size, 1.3);
  },

  glossary(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, sheet.between(0.18, 0.32));
    const size = sheet.between(9, 11.5);
    const top = heading(sheet, lefts[0], 70, size * 1.6);
    const rows = sheet.names(sheet.whole(3, 12)).map((name): [string, string] => [name, sheet.paragraph(1, 2)]);
    rowsAcross(sheet, rows, lefts, rooms, top, size, 1.35, size * sheet.between(0.2, 1), sheet.random() < 0.5);
  },

  cv(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, sheet.between(0.16, 0.28));
    const size = sheet.between(9, 11.5);
    let y = heading(sheet, lefts[0], 60, size * 2);
    let year = 2024;
    for (let part = 0; part < sheet.whole(2, 3); part += 1) {
      y = heading(sheet, lefts[0], y, size * 1.3);
      const rows = Array.from({ length: sheet.whole(1, 4) }, (): [string, string] => {
        year -= 2;
        return [`${year} – ${year + 2}`, sheet.random() < 0.35 ? sheet.phrase(3) : `${sheet.phrase(3)}. ${sheet.paragraph(1, 2)}`];
      });
      y = rowsAcross(sheet, rows, lefts, rooms, y, size, 1.35, size * sheet.between(0.2, 0.9)) + size;
    }
  },

  weeklyPlan(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, sheet.between(0.16, 0.28));
    const size = sheet.between(9, 11.5);
    const top = heading(sheet, lefts[0], 70, size * 1.6);
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].slice(0, sheet.whole(3, 7));
    const rows = days.map((day): [Cell, Cell] => [day, Array.from({ length: sheet.whole(1, 3) }, () =>
      sheet.random() < 0.5 ? sheet.phrase(sheet.whole(2, 5)) : sheet.sentence())]);
    rowsAcross(sheet, rows, lefts, rooms, top, size, 1.35, size * sheet.between(0.2, 1), sheet.random() < 0.5);
  },

  clauses(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, 0.5);
    const size = sheet.between(9, 11.5);
    let top = heading(sheet, lefts[0], 70, size * 1.6);
    if (sheet.random() < 0.5) top = around(sheet, lefts[0], top, size, 1.35);
    const translated = sheet.random() < 0.5;
    const marked = !translated && sheet.random() < 0.6;
    const rows = Array.from({ length: sheet.whole(2, 7) }, (): [string, string] => {
      const other = Array.from({ length: sheet.whole(4, 12) }, () => sheet.pick(foreign)).join(' ');
      return [`${marked ? 'OLD. ' : ''}${sheet.paragraph(1, 3)}`,
        translated ? `${other.replace(/^./, (letter) => letter.toUpperCase())}.` : `${marked ? 'NEW. ' : ''}${sheet.paragraph(1, 3)}`];
    });
    const end = rowsAcross(sheet, rows, lefts, rooms, top, size, 1.35, size * sheet.between(0.4, 1.3));
    if (sheet.random() < 0.5) around(sheet, lefts[0], end + size, size, 1.35);
  },

  answerChoices(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, 0.5);
    const size = sheet.between(9, 11.5);
    let y = heading(sheet, lefts[0], 60, size * 1.6);
    const inColumns = sheet.random() < 0.3;
    for (let question = 1; question <= sheet.whole(2, 7); question += 1) {
      const text = `${question}. ${sheet.sentence().replace(/\.$/, '?')}`;
      y += sheet.set(text, lefts[0], y, width - 2 * lefts[0], { size }, 1.35) + size * 0.3;
      sheet.order.push(text);
      const answers = ['A', 'B', 'C', 'D'].map((letter) => `${letter}. ${sheet.phrase(sheet.whole(1, 3))}`);
      for (const [at, answer] of answers.entries()) {
        const [row, side] = inColumns ? [at % 2, Math.floor(at / 2)] : [Math.floor(at / 2), at % 2];
        sheet.set(answer, lefts[side]! + size, y + row * size * 1.4, rooms[0], { size }, 1.35);
        sheet.order.push(answer);
      }
      y += size * 2.8 + size * sheet.between(0.5, 1.4);
    }
  },

  form(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, sheet.between(0.25, 0.4));
    const size = sheet.between(9, 11.5);
    const top = heading(sheet, lefts[0], 70, size * 1.6);
    const rows = sheet.names(sheet.whole(3, 9)).map((name): [string, string] => [`${name}:`, sheet.random() < 0.8 ? sheet.phrase(sheet.whole(1, 3)) : sheet.sentence()]);
    const end = rowsAcross(sheet, rows, lefts, rooms, top, size, 1.35, size * sheet.between(0.2, 1));
    around(sheet, lefts[0], end + size, size, 1.35);
  },

  invoice(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, 0.55);
    const size = sheet.between(9, 11);
    let y = heading(sheet, lefts[0], 60, size * 2);
    const sides = [0, 1].map(() => Array.from({ length: sheet.whole(2, 4) }, () => sheet.phrase(sheet.whole(1, 3))));
    const before = sheet.order.length;
    for (const [side, lines] of sides.entries()) {
      lines.forEach((line, index) => sheet.set(line, lefts[side]!, y + index * size * 1.35, rooms[side]!, { size }, 1.35));
      sheet.order.push(...lines);
    }
    y += 5 * size * 1.35 + size;
    const xs = [lefts[0], lefts[0] + 230, lefts[0] + 300, lefts[0] + 380];
    for (const row of [['Item', 'Count', 'Price', 'Sum'], ...Array.from({ length: sheet.whole(3, 7) }, () =>
      [sheet.phrase(2), `${sheet.whole(1, 9)}`, `${sheet.whole(10, 99)}.00`, `${sheet.whole(100, 999)}.00`])]) {
      row.forEach((cell, column) => sheet.set(cell, xs[column]!, y, 200, { size }, 1.35));
      sheet.order.push(...row);
      y += size * 1.7;
    }
    around(sheet, lefts[0], y + size, size, 1.35);
    const [left, right] = sides as [string[], string[]];
    const across = Array.from({ length: Math.max(left.length, right.length) }, (_, row) => [left[row], right[row]]).flat().filter((line) => line !== undefined);
    return [[...sheet.order.slice(0, before), ...across, ...sheet.order.slice(before + across.length)]];
  },

  /** A narrow column of remarks beside the main text. */
  sidebar(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, sheet.between(0.6, 0.7));
    const size = sheet.between(9, 11);
    const top = heading(sheet, lefts[0], 70, size * 1.6);
    pour(sheet, Array.from({ length: 5 }, () => ({ text: sheet.paragraph(2, 4), after: size * 0.7 })), [{ x: lefts[0], room: rooms[0] }], top, 780, size, 1.4);
    pour(sheet, Array.from({ length: 4 }, () => ({ text: sheet.paragraph(1, 2), after: size * 0.7 })), [{ x: lefts[1], room: rooms[1] }], top, 780, size * 0.85, 1.35);
  },

  /** A label with two cells of text, as in a plan for two groups. */
  threeCells(sheet: Sheet) {
    const margin = sheet.between(50, 75);
    const gutter = sheet.between(12, 28);
    const label = sheet.between(60, 90);
    const room = (width - 2 * margin - label - 2 * gutter) / 2;
    const lefts = [margin, margin + label + gutter, margin + label + 2 * gutter + room];
    const size = sheet.between(8.5, 10.5);
    let y = heading(sheet, margin, 70, size * 1.7);
    if (sheet.random() < 0.6) y = around(sheet, margin, y, size, 1.35);
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].slice(0, sheet.whole(2, 5));
    for (const day of days) {
      const cells = [day, sheet.paragraph(1, 2), sheet.paragraph(1, 2)];
      y += Math.max(...cells.map((text, side) => sheet.set(text, lefts[side]!, y, side === 0 ? label : room, { size }, 1.35))) + size * sheet.between(0.2, 1);
      sheet.order.push(...cells);
    }
    if (sheet.random() < 0.6) around(sheet, margin, y + size, size, 1.35);
  },

  /** Two lists under two headings. */
  prosAndCons(sheet: Sheet) {
    const columns = columnsOf(sheet, 2);
    const size = sheet.between(9, 11.5);
    const top = heading(sheet, columns[0]!.x, 70, size * 1.7);
    const isLong = sheet.random() < 0.5;
    const count = sheet.whole(3, 6);
    for (const [side, column] of columns.entries()) {
      const items = Array.from({ length: count + (sheet.random() < 0.4 ? 1 : 0) }, () => isLong ? sheet.sentence() : `${sheet.pick(subjects)} ${sheet.pick(verbs)} ${sheet.pick(objects).split(' ').at(-1)!}.`);
      pour(sheet, [{ text: ['For', 'Against'][side]!, bold: true, after: size * 0.4 }, ...items.map((text) => ({ text, after: size * 0.4 }))], [column], top, 800, size, 1.35);
    }
  },

  /** Lines of a poem beside those of its translation. */
  verses(sheet: Sheet) {
    const size = sheet.between(9.5, 12);
    const x = sheet.between(60, 90);
    const top = heading(sheet, x, 70, size * 1.6);
    const lines = sheet.whole(4, 14);
    const first = Array.from({ length: lines }, () => sheet.pick(subjects).toLowerCase() + ' ' + sheet.pick(verbs));
    const second = Array.from({ length: lines }, () => `${sheet.pick(foreign)} ${sheet.pick(foreign)}`);
    const right = x + Math.max(...first.map((line) => lengthOf(line, size))) + sheet.between(8, 40);
    for (const [side, own] of [first, second].entries()) {
      let y = top;
      for (const [index, line] of own.entries()) {
        y += sheet.set(line, side === 0 ? x : right, y, 400, { size }, 1.4) + (index % 4 === 3 ? size : 0);
        sheet.order.push(line);
      }
    }
    // One or more verses at a time are as good as one whole language after the other.
    const verses = Array.from({ length: Math.ceil(lines / 4) }, (_, verse) => [first, second].map((own) => own.slice(verse * 4, verse * 4 + 4)));
    const readings = (from: number): string[][] => from === verses.length ? [[]]
      : verses.slice(from).flatMap((_, count) => readings(from + count + 1).map((rest) => {
        const group = verses.slice(from, from + count + 1);
        return [...[0, 1].flatMap((side) => group.flatMap((verse) => verse[side]!)), ...rest];
      }));
    return readings(0).map((reading) => [sheet.order[0]!, ...reading]);
  },

  /** Short sentences beside their translation, one pair on each line. */
  phrasebook(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, 0.5);
    const size = sheet.between(9, 11);
    const top = heading(sheet, lefts[0], 70, size * 1.6);
    const rows = Array.from({ length: sheet.whole(4, 12) }, (): [string, string] => [`${sheet.pick(subjects)} ${sheet.pick(verbs)}?`, `${sheet.pick(foreign).replace(/^./, (letter) => letter.toUpperCase())} ${sheet.pick(foreign)} ?`]);
    rowsAcross(sheet, rows, lefts, rooms, top, size, 1.35, size * sheet.between(0.1, 0.8));
  },

  /** What is needed on the left, what to do on the right. */
  recipe(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, sheet.between(0.25, 0.35));
    const size = sheet.between(9, 11);
    const top = heading(sheet, lefts[0], 70, size * 1.8);
    const things = Array.from({ length: sheet.whole(4, 9) }, () => ({ text: `${sheet.whole(1, 9) * 50} g ${sheet.pick(nouns).toLowerCase()}`, after: size * 0.2 }));
    const steps = Array.from({ length: sheet.whole(3, 6) }, () => ({ text: sheet.paragraph(1, 3), after: size * 0.7 }));
    pour(sheet, things, [{ x: lefts[0], room: rooms[0] }], top, 800, size, 1.35);
    pour(sheet, steps, [{ x: lefts[1], room: rooms[1] }], top, 800, size, 1.35);
  },

  /** Speakers beside what they say. */
  dialogue(sheet: Sheet) {
    const { lefts, rooms } = twoCells(sheet, sheet.between(0.15, 0.22));
    const size = sheet.between(9, 11.5);
    const top = heading(sheet, lefts[0], 70, size * 1.6);
    const speakers = [`${sheet.pick(nouns)}:`, `${sheet.pick(nouns)}:`];
    const rows = Array.from({ length: sheet.whole(4, 14) }, (_, index): [string, string] => [speakers[index % 2]!, sheet.random() < 0.4 ? sheet.phrase(4) : sheet.paragraph(1, 2)]);
    rowsAcross(sheet, rows, lefts, rooms, top, size, 1.35, size * sheet.between(0, 0.8));
  },

  /** Bold questions with their answers, one after the other down two columns. */
  faq(sheet: Sheet) {
    const columns = columnsOf(sheet, 2);
    const size = sheet.between(9, 11.5);
    const top = heading(sheet, columns[0]!.x, 70, size * 1.7);
    const flow = Array.from({ length: 24 }, (_, index): Flow => index % 2 === 0
      ? { text: sheet.sentence().replace(/\.$/, '?'), bold: true, after: size * 0.2 } : { text: sheet.paragraph(1, 3), after: size * 0.9 });
    pour(sheet, flow, columns, top, sheet.between(400, 780), size, 1.35);
  },

  /** A heading across the page between two stretches of columns. */
  twoArticles(sheet: Sheet) {
    const columns = columnsOf(sheet, 2);
    const size = sheet.between(9, 11);
    let top = sheet.between(50, 80);
    for (const height of [sheet.between(120, 300), sheet.between(120, 300)]) {
      top = around(sheet, columns[0]!.x, heading(sheet, columns[0]!.x, top, size * 1.7), size, 1.3);
      pour(sheet, Array.from({ length: 20 }, () => ({ text: sheet.paragraph(1, 4), after: size * 0.7 })), columns, top, top + height, size, 1.3);
      top += height + size * 2;
    }
  },

  /** Entries with page numbers in three narrow columns. */
  index(sheet: Sheet) {
    const columns = columnsOf(sheet, 3);
    const size = sheet.between(8, 10);
    const top = heading(sheet, columns[0]!.x, 70, size * 1.8);
    const names = [...new Set(Array.from({ length: 90 }, () => `${sheet.pick(nouns)}, ${sheet.pick(nouns).toLowerCase()}`))].sort();
    pour(sheet, names.map((name) => ({ text: `${name}, ${Array.from({ length: sheet.whole(1, 4) }, () => sheet.whole(1, 300)).join(', ')}`, after: 0, hanging: size })), columns, top, sheet.between(300, 700), size, 1.3);
  },

  /** A scanned book with wide spaces between its sentences. */
  scannedPage(sheet: Sheet) {
    sheet.scan();
    const columns = columnsOf(sheet, sheet.whole(1, 2));
    const size = sheet.between(9, 12);
    const flow = Array.from({ length: 60 }, () => ({ text: sheet.paragraph(2, 5), after: 0, indent: size * 1.5 }));
    pour(sheet, flow, columns, sheet.between(60, 90), 780, size, sheet.between(1.25, 1.5));
  },

  /** Lines of a scanned page that run beside a picture and on below it. */
  scannedPlate(sheet: Sheet) {
    sheet.scan();
    const [{ x, room }] = columnsOf(sheet, 1) as [{ x: number; room: number }];
    const size = sheet.between(9, 12);
    const leading = sheet.between(1.25, 1.5);
    const plate = room * sheet.between(0.4, 0.6);
    const isLeft = sheet.random() < 0.5;
    const top = 70;
    const lines = sheet.whole(8, 22);
    const bottom = top + lines * size * leading;
    const narrow = { x: isLeft ? x + plate + size * 1.5 : x, room: room - plate - size * 1.5 };
    const own = sheet.wrap(sheet.paragraph(12, 16), size, narrow.room);
    own.slice(0, lines).forEach((line, index) => sheet.put(line, narrow.x, top + index * size * leading, { size }, narrow.x + narrow.room));
    const below = sheet.wrap(own.slice(lines).join(' '), size, room);
    below.forEach((line, index) => sheet.put(line, x, bottom + index * size * leading, { size }, index < below.length - 1 ? x + room : undefined));
    sheet.ink = [sheet.box(isLeft ? x : x + room - plate, top, isLeft ? x + plate : x + room, bottom - size)];
    sheet.order.push([...own.slice(0, lines), ...below].join(' '));
  },

  /** Exponents, notes and stacked bounds in running text. */
  raisedRuns(sheet: Sheet) {
    sheet.justified = false;
    sheet.inWords = false;
    const columns = columnsOf(sheet, sheet.whole(1, 2));
    const size = sheet.between(9, 11.5);
    const small = size * 0.65;
    for (const { x, room } of columns) {
      let y = 70;
      const lines: string[] = [];
      while (y < 760) {
        const [line] = sheet.wrap(sheet.sentence(), size, room - size * 7) as [string];
        sheet.put(line, x, y, { size });
        const end = x + lengthOf(line, size);
        if (sheet.random() < 0.3) {
          sheet.put('+16', end + 1, y - size * 0.25, { size: small });
          sheet.put('-18', end + 1, y + size * 0.5, { size: small });
          sheet.put('units', end + lengthOf('+16', small) + size * 0.4, y, { size });
          lines.push(`${line} +16 -18 units`);
        } else if (sheet.random() < 0.5) {
          sheet.put('20', end + 1, y - size * 0.2, { size: small });
          sheet.put('or so', end + lengthOf('20', small) + size * 0.4, y, { size });
          lines.push(`${line} 20 or so`);
        } else lines.push(line);
        y += size * 1.45;
      }
      sheet.order.push(...lines);
    }
  },

  /** A line printed sideways in the margin of two columns. */
  sideStamp(sheet: Sheet) {
    proseColumns(sheet, 2, [2, 4]);
    const angle = sheet.pick([90, 270]);
    sheet.placed.push({ group: -1, run: { text: `Preprint ${sheet.phrase(3)}`, origin: 'digital', angle, fontSize: 14 / height, fontName: 'Test', bbox: sheet.box(14, 250, 28, 520) } });
  },

  /** A chart whose scale and legend are ordinary text, between two paragraphs. */
  chart(sheet: Sheet) {
    const size = sheet.between(9, 11.5);
    const x = sheet.between(55, 85);
    const room = width - 2 * x;
    let y = around(sheet, x, 70, size, 1.35) + size;
    const caption = `Figure ${sheet.whole(1, 9)}. ${sheet.phrase(4)}`;
    const isAbove = sheet.random() < 0.5;
    if (isAbove) {
      sheet.set(caption, x, y, room, { size, bold: true }, 1.35);
      sheet.order.push(caption);
      y += size * 1.8;
    }
    const tall = sheet.between(120, 220);
    const small = size * 0.8;
    sheet.draw(x + 30, y, x + room, y + tall);
    for (let step = 0; step <= 4; step += 1) sheet.put(`${step * 10}`, x + 12, y + tall * (1 - step / 4) * 0.9, { size: small });
    y += tall + size * 0.4;
    for (let year = 0; year < 8; year += 1) sheet.put(`${1980 + year * 5}`, x + 30 + year * (room - 60) / 8, y, { size: small });
    y += size * 1.6;
    for (let row = 0; row < sheet.whole(1, 2); row += 1) {
      for (const side of [0, 1]) {
        const left = x + 30 + side * room / 2;
        sheet.draw(left, y + small * 0.45, left + size * 2, y + small * 0.45 + 1.4);
        sheet.put(sheet.phrase(3), left + size * 2.6, y, { size: small });
      }
      y += size * 1.3;
    }
    y += size * 0.6;
    if (!isAbove) {
      sheet.set(caption, x, y, room, { size, bold: true }, 1.35);
      sheet.order.push(caption);
      y += size * 1.8;
    }
    around(sheet, x, y + size, size, 1.35);
  },

  /** Numbered recitals with their numbers set apart, centred titles, and rules at the top and the bottom. */
  recitals(sheet: Sheet) {
    const size = sheet.between(8.5, 11);
    const x = sheet.between(50, 80);
    const room = width - 2 * x;
    const indent = size * sheet.between(2.4, 3.2);
    sheet.draw(x, 48, x + room, 48.6);
    sheet.draw(x, 800, x + room, 800.6);
    let number = sheet.whole(1, 170);
    let y = 70;
    while (y < 620) {
      if (sheet.random() < 0.3) {
        const title = sheet.phrase(2);
        sheet.set(title, (width - lengthOf(title, size)) / 2, y + size, room, { size, bold: true }, 1.35);
        sheet.order.push(title);
        y += size * 3.4;
      }
      const text = sheet.paragraph(1, 4);
      sheet.put(`(${number})`, x, y, { size });
      y += sheet.set(text, x + indent, y, room - indent, { size }, 1.25) + size * 0.9;
      sheet.order.push(`(${number}) ${text}`);
      number += 1;
    }
  },

  /** Two columns of a novel between a rule at the top and one at the bottom. */
  ruledColumns(sheet: Sheet) {
    const columns = columnsOf(sheet, 2);
    const size = sheet.between(9, 11);
    const end = columns[1]!.x + columns[1]!.room;
    sheet.draw(columns[0]!.x, 50, end, 50.5);
    sheet.draw(columns[0]!.x, 790, end, 790.5);
    pour(sheet, Array.from({ length: 60 }, () => ({ text: sheet.random() < 0.4 ? `${sheet.phrase(2)}?` : sheet.paragraph(1, 3), after: 0, indent: size * 1.4 })), columns, 64, 780, size, 1.3);
  },

  /** Chapters that open with a capital as tall as two or three lines. */
  dropCapitals(sheet: Sheet) {
    const size = sheet.between(9.5, 12);
    const leading = sheet.between(1.25, 1.4);
    const x = sheet.between(60, 90);
    const room = width - 2 * x;
    let y = 70;
    for (let part = 0; part < 2; part += 1) {
      y = heading(sheet, x, y, size * 1.6);
      const text = sheet.paragraph(4, 7);
      const deep = sheet.whole(2, 3);
      const capital = size * leading * (deep - 1) + size;
      const inset = lengthOf(text[0]!, capital) + size * 0.4;
      const lines = sheet.wrap(text.slice(1), size, room - inset);
      const later = sheet.wrap(lines.slice(deep).join(' '), size, room);
      sheet.put(text[0]!, x, y, { size: capital });
      lines.slice(0, deep).forEach((line, index) => sheet.put(line, x + inset, y + index * size * leading, { size }, x + room));
      later.forEach((line, index) => sheet.put(line, x, y + (deep + index) * size * leading, { size }, index < later.length - 1 ? x + room : undefined));
      sheet.order.push(text);
      y += (deep + later.length) * size * leading + size * 2;
    }
  },

  /** A list of works in two columns, where all but the first line of an entry are indented. */
  bibliography(sheet: Sheet) {
    const size = sheet.between(8.5, 10.5);
    const flow = Array.from({ length: 50 }, () => ({ text: `${sheet.pick(nouns)}, ${sheet.pick(nouns)}. ${sheet.whole(1950, 2020)}. ${sheet.paragraph(1, 2)}`, after: sheet.justified ? 0 : size * 0.3, hanging: size * 1.2 }));
    pour(sheet, flow, columnsOf(sheet, 2), 70, 780, size, 1.3);
  },

  /** An old magazine whose columns stand as close as words, and whose recognition often read across them. */
  scannedMagazine(sheet: Sheet) {
    sheet.scan();
    const count = sheet.whole(2, 3);
    const size = sheet.between(7, 9);
    const gutter = size * sheet.between(0.7, 1.1);
    const room = (width - 80 - gutter * (count - 1)) / count;
    const flow = Array.from({ length: 80 }, () => ({ text: sheet.paragraph(3, 7), after: 0, indent: size * 1.2 }));
    pour(sheet, flow, Array.from({ length: count }, (_, index) => ({ x: 40 + index * (room + gutter), room })), 60, sheet.between(500, 780), size, 1.3);
    if (sheet.random() < 0.5) sheet.placed.sort((a, b) => a.run.bbox[1] - b.run.bbox[1] || a.run.bbox[0] - b.run.bbox[0]);
  },
} satisfies Record<string, (sheet: Sheet) => string[][] | void>;

export const layoutKinds = Object.keys(kinds) as LayoutKind[];
/** Kinds that are nothing but prose in columns, which must arrive as text. */
export const proseKinds: readonly LayoutKind[] = ['oneColumn', 'twoColumns', 'twoColumnsOfShortParagraphs', 'threeColumns', 'threeColumnsOfShortParagraphs', 'twoArticles'];

export function randomLayout(kind: LayoutKind, seed: number): RandomLayout {
  const sheet = new Sheet(randomFrom(seed * 7919 + layoutKinds.indexOf(kind) * 104_729));
  const others = (kinds[kind] as (sheet: Sheet) => string[][] | void)(sheet) ?? [];
  return { kind, page: sheet.finish(), orders: [sheet.order, ...others] };
}
