import { median, middleOf, widthOf } from './geometry.ts';
import type { Box } from './geometry.ts';
import { endsSentence } from './text.ts';

/** One line of a column, or of a cell beside another. */
export type Line = {
  box: Box;
  size: number;
  text: string;
  bold: boolean;
  /** Positions in the file of the runs on this line, or none for recognized text. */
  drawn: readonly number[];
};

/**
 * How two pieces of text that stand side by side are read.
 * - `columns`: first all of the left side, then all of the right side. `proven` when the text itself shows it.
 * - `rows`: across, row by row, starting at `tops`.
 * - `either`: one entry on each side, so both ways give the same text.
 * - `table`: short cells in line with each other, which are shown as a picture.
 * - `doubt`: both are possible, and a wrong guess would change the text without a trace.
 */
export type Facing =
  | { read: 'columns'; proven: boolean }
  | { read: 'rows'; tops: number[] }
  | { read: 'either' }
  | { read: 'table' }
  | { read: 'doubt' };

type Side = {
  lines: readonly Line[];
  /** Indexes of the lines that begin an entry. */
  starts: number[];
};

const pitchesOf = (lines: readonly Line[]) => lines.slice(1).map((line, index) => middleOf(line.box) - middleOf(lines[index]!.box));

/** The usual distance between lines of one paragraph. */
function usualPitch(lines: readonly Line[]) {
  const pitches = pitchesOf(lines).sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length * 0.2)] ?? Infinity;
}

/** Entries of one line show only the distance between rows, so type of the same size is measured together. */
export function usualPitches(left: readonly Line[], right: readonly Line[]): [left: number, right: number] {
  // Even where titles outnumber the lines of text, the smaller type is the text.
  const typeSize = (lines: readonly Line[]) => lines.map(({ size }) => size).sort((x, y) => x - y)[Math.floor((lines.length - 1) / 4)]!;
  const [a, b] = [typeSize(left), typeSize(right)];
  const pitches = [Math.min(usualPitch(left), a * 1.9), Math.min(usualPitch(right), b * 1.9)] as [number, number];
  const isSameType = Math.max(a, b) < Math.min(a, b) * 1.06;
  return isSameType ? [Math.min(...pitches), Math.min(...pitches)] : pitches;
}

const isRecognized = ({ drawn }: Line) => drawn.length === 0;

/** Extra space above a line. Digital lines of one paragraph are spaced exactly alike. */
export function isSpaced(line: Line, before: Line, usual: number) {
  const pitch = middleOf(line.box) - middleOf(before.box);
  return pitch > (isRecognized(line) ? usual * 1.3 : usual + line.size * 0.12);
}

const isRestyled = (line: Line, before: Line) => line.bold !== before.bold ||
  Math.max(line.size, before.size) > Math.min(line.size, before.size) * (isRecognized(line) ? 1.25 : 1.12);

const marker = /^(?:[•◦▪▸‣●○■□]|\(?(?:\d{1,3}|\p{L})[.)]|\[\d{1,3}\])\s/u;

function firstWordWidth({ text, box }: Line) {
  return text.split(' ', 1)[0]!.length / Math.max(1, text.length) * widthOf(box);
}

const dateLike = /^(?:\d{4}\b|\d{1,4}$|\d{1,2}[.:/h]\d{2}|\d{1,2}\.?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+\d|$)|(?:day|week|session|lesson|step|unit)\s+\d)/i;
/** A date, or a name that ends with a colon, always stands for an entry. */
export const isKey = ({ text }: Line) => text.length <= 48 && (text.endsWith(':') || (dateLike.test(text) && text.length <= 24));

/**
 * Names or whole sentences, one on each line except where one of them wraps. A paragraph soon
 * has more lines that go on in small letters.
 */
function findListLines(lines: readonly Line[]) {
  // Hebrew, Chinese and others have no small letters, so nothing shows which lines go on.
  if (lines.some(({ text }) => /\p{Lo}/u.test(text) && !/[\p{Lu}\p{Ll}]/u.test(text))) return null;
  const starts = lines.flatMap(({ text }, index) => index === 0 || !/^\p{Ll}/u.test(text) ? [index] : []);
  const isShort = lines.reduce((total, { text }) => total + text.length, 0) / lines.length <= 28;
  const ended = lines.filter(({ text }) => endsSentence(text)).length;
  return starts.length >= 3 && starts.length >= lines.length * 0.8 &&
    ((isShort && starts.length === lines.length) || ended >= starts.length * 0.8) ? starts : null;
}

function readSide(lines: readonly Line[], usual: number, right: number): Side {
  if (lines.every(isKey)) return { lines, starts: lines.map((_, index) => index) };
  const listed = findListLines(lines);
  if (listed) return { lines, starts: listed };
  const spaced = lines.flatMap((line, index) => index > 0 && isSpaced(line, lines[index - 1]!, usual) ? [index] : []);
  // Where space separates the entries, a sentence that happens to end with its line starts none.
  const starts = lines.flatMap((line, index) => {
    const before = lines[index - 1];
    if (!before || spaced.includes(index) || isRestyled(line, before) || marker.test(line.text)) return [index];
    if (spaced.length > 0) return [];
    const endedShort = before.box[2] + firstWordWidth(line) + line.size * 0.6 < right - line.size * 0.5;
    return endedShort ? [index] : [];
  });
  return { lines, starts };
}

type Pair = { left: number; right: number };

/** Entries of both sides that begin on the same line. */
function pairStarts(left: Side, right: Side, usual: number, all: boolean): Pair[] {
  const reach = Math.min(usual, median(left.lines.map(({ size }) => size)) * 1.2) * 0.35;
  return left.starts.flatMap((start) => {
    const y = middleOf(left.lines[start]!.box);
    const candidates = all ? right.lines.map((_, index) => index) : right.starts;
    const match = candidates.find((index) => Math.abs(middleOf(right.lines[index]!.box) - y) < reach);
    return match === undefined ? [] : [{ left: start, right: match }];
  });
}

/**
 * Rows of a list of terms. A long term stands alone above its text, several terms can share one
 * text, and the page can begin with the rest of a text whose term is on the page before. Null when
 * a term does not stand where a text begins.
 */
function pairLabels(left: Side, right: Side, usual: number): Pair[] | null {
  const pairs: Pair[] = [];
  let first: number | undefined;
  for (const [position, start] of left.starts.entries()) {
    const line = left.lines[start]!;
    const next = left.lines[left.starts[position + 1] ?? Infinity];
    const below = right.lines.findIndex(({ box }) => middleOf(box) > middleOf(line.box) - usual * 0.35);
    const distance = below < 0 ? Infinity : middleOf(right.lines[below]!.box) - middleOf(line.box);
    first ??= start;
    const isLevel = distance < usual * 0.35;
    const opensText = right.starts.includes(below) ? isLevel || distance > usual * 0.65 : isLevel && pairs.length > 0;
    if (opensText && distance < usual * 1.6 && (!next || distance < middleOf(next.box) - middleOf(line.box) - usual * 0.35)) {
      pairs.push({ left: first, right: below });
      first = undefined;
    } else if (!next || isSpaced(next, line, usual)) return null;
  }
  return pairs;
}

type Numbered = { value: number; style: string };

function numberOf(text: string): Numbered | null {
  const digits = /^[([]?(\d{1,3})[.)\]](?=\s|$)/.exec(text)?.[1];
  if (digits) return { value: Number(digits), style: 'n' };
  const letter = /^\(?([A-Za-z])[.)](?=\s)/.exec(text)?.[1];
  if (letter) return { value: letter.toLowerCase().charCodeAt(0), style: letter === letter.toLowerCase() ? 'a' : 'A' };
  return null;
}

const countsBy = (values: readonly number[], step: number) => values.every((value, index) => index === 0 || value === values[index - 1]! + step);

/** What numbers or letters in front of the entries say about their order. */
function readNumbers(left: Side, right: Side): 'down' | 'across' | null {
  // A question above its answers has a number of another kind and faces nothing.
  const top = Math.max(left.lines[0]!.box[1], right.lines[0]!.box[1]);
  const [a, b] = [left, right].map(({ lines }) =>
    lines.filter(({ box }) => box[3] > top).flatMap(({ text }) => numberOf(text) ?? [])) as [Numbered[], Numbered[]];
  if (a.length === 0 || b.length === 0 || a.length + b.length < 3) return null;
  if (new Set([...a, ...b].map(({ style }) => style)).size > 1) return null;
  const [first, second] = [a.map(({ value }) => value), b.map(({ value }) => value)];
  if (countsBy(first, 1) && countsBy(second, 1)) {
    if (second[0] === first.at(-1)! + 1) return 'down';
    // The same numbers on both sides belong to a text and its counterpart.
    if (first.length >= 2 && first.length === second.length && first[0] === second[0]) return 'across';
  }
  return countsBy(first, 2) && countsBy(second, 2) && second[0] === first[0]! + 1 && first.length - second.length <= 1 ? 'across' : null;
}

const entriesOf = ({ lines, starts }: Side) => starts.map((start) => lines[start]!.text);

/** In alphabetical order, apart from page numbers and the odd line that belong to the entry above. */
function isSorted(entries: readonly string[]) {
  const names = entries.map((entry) => entry.replace(/[^\p{L}]+/gu, ' ').trim()).filter(Boolean);
  const steps = names.slice(1).filter((name, index) => names[index]!.localeCompare(name, 'en') > 0).length;
  if (new Set(names).size < names.length * 0.6) return false;
  return names.length >= entries.length * 0.6 && steps <= Math.floor(entries.length / 12);
}

/** An alphabetical list that goes on in the next column. */
function runsAlphabetically(left: Side, right: Side) {
  const [first, second] = [entriesOf(left), entriesOf(right)];
  return first.length >= 2 && second.length >= 2 && first.length + second.length >= 6 && isSorted([...first, ...second]) &&
    first[0] !== second.at(-1);
}

/** The right column goes on in the middle of the sentence that the left one ends with. */
function runsOn(left: Side, right: Side) {
  return !endsSentence(left.lines.at(-1)!.text) && /^\p{Ll}/u.test(right.lines[0]!.text) && left.starts.length < left.lines.length;
}

/** A sentence of prose that goes on from a full line above, which no cell of a row does. */
function goesOnAt({ lines }: Side, index: number, right: number, usual: number) {
  const [before, line] = [lines[index - 1], lines[index]!];
  return before !== undefined && before.text.length >= 30 && /^\p{Ll}/u.test(line.text) && !endsSentence(before.text) && !isSpaced(line, before, usual) &&
    before.box[2] + firstWordWidth(line) + line.size * 0.6 >= right - line.size * 0.5;
}

/** Each side repeats a word of its own at the start of every entry, as in old and new versions. */
function repeatsOpenings(left: Side, right: Side, pairs: readonly Pair[]) {
  const openings = (side: Side, key: 'left' | 'right') =>
    new Set(pairs.map((pair) => side.lines[pair[key]]!.text.split(' ', 1)[0]!.replace(/[^\p{L}]/gu, '')));
  const [a, b] = [openings(left, 'left'), openings(right, 'right')];
  const [first, second] = [[...a][0], [...b][0]];
  return pairs.length >= 2 && a.size === 1 && b.size === 1 && first !== '' && second !== '' && first !== second;
}

/** Lines that are far shorter than those beside them and each stand for an entry. */
function isLabelSide(side: Side, other: Side) {
  const average = (lines: readonly Line[]) => lines.reduce((total, { text }) => total + text.length, 0) / lines.length;
  return average(side.lines) <= 28 && Math.max(...side.lines.map(({ text }) => text.length)) <= 48 &&
    side.starts.length >= side.lines.length * 0.75 && (average(other.lines) > average(side.lines) * 1.5 || side.lines.every(isKey));
}

/** Lines of the other side that a label leaves without a neighbour, before the next label. */
function hasHoles(side: Side, other: Side, usual: number) {
  return side.starts.slice(1).some((start) => {
    const [above, below] = [middleOf(side.lines[start - 1]!.box), middleOf(side.lines[start]!.box)];
    return other.lines.some(({ box }) => middleOf(box) > above + usual * 0.6 && middleOf(box) < below - usual * 0.6);
  });
}

/**
 * Whether the file draws a whole cell and then the one beside it, row by row. Only a first cell
 * of several lines shows that, because some programs write every page line by line.
 */
function isDrawnInRows(left: Side, right: Side, pairs: readonly Pair[]) {
  const cells = pairs.flatMap((pair, row) => (['left', 'right'] as const).map((key) => {
    const side = key === 'left' ? left : right;
    return side.lines.slice(row === 0 ? 0 : pair[key], pairs[row + 1]?.[key]);
  }));
  if (!cells.some((cell, index) => index % 2 === 0 && cell.length > 1) || cells.flat().some(isRecognized)) return false;
  let last = -1;
  return cells.every((cell) => {
    const drawn = cell.flatMap((line) => line.drawn);
    const isLater = Math.min(...drawn) > last;
    last = Math.max(...drawn);
    return isLater;
  });
}

/** The file draws the whole left side before the right one, which programs do for columns and not for rows. */
function isDrawnInColumns(left: Side, right: Side) {
  const [first, second] = [left, right].map(({ lines }) => lines.flatMap(({ drawn }) => drawn)) as [number[], number[]];
  return first.length >= 3 && second.length >= 3 && Math.max(...first) < Math.min(...second);
}

/**
 * A list that runs on evenly past every place where the other side begins an entry. Beside
 * paragraphs with their usual space between them, that is a second column and not a row.
 */
function readThrough(side: Side, other: Side, pairs: readonly Pair[], key: 'left' | 'right', usual: number): 'columns' | 'doubt' | null {
  if (side.starts.length <= pairs.length) return null;
  const otherKey = key === 'left' ? 'right' : 'left';
  const inner = pairs.filter((pair) => pair.left > 0 && pair.right > 0);
  if (inner.length === 0 || inner.some((pair) => isSpaced(side.lines[pair[key]]!, side.lines[pair[key] - 1]!, usual))) return null;
  const gaps = inner.map((pair) => middleOf(other.lines[pair[otherKey]]!.box) - middleOf(other.lines[pair[otherKey] - 1]!.box));
  return Math.max(...gaps) - Math.min(...gaps) < usual * 0.35 && Math.max(...gaps) < usual * 2.1 ? 'columns' : 'doubt';
}

/**
 * Decides how two sides are read. Columns are the default. Rows need entries that begin
 * together and one more sign: unequal cells that wait for each other, labels, numbers that
 * count across, or a file that draws them row by row. `edges` are the right margins.
 */
export function readFacing(leftLines: readonly Line[], rightLines: readonly Line[], edges: readonly [left: number, right: number]): Facing {
  const [leftUsual, rightUsual] = usualPitches(leftLines, rightLines);
  const usual = Math.min(leftUsual, rightUsual);
  const [left, right] = [readSide(leftLines, leftUsual, edges[0]), readSide(rightLines, rightUsual, edges[1])];
  const numbers = readNumbers(left, right);
  if (left.starts.length === 1 && right.starts.length === 1) return { read: 'either' };
  const isAlphabetical = runsAlphabetically(left, right);
  const hasTallCells = left.starts.length < left.lines.length || right.starts.length < right.lines.length;
  // Read across, such numbers or names would jump back and forth.
  if (numbers === 'down' || (numbers === null && isAlphabetical && !hasTallCells && !left.lines.every(isKey))) return { read: 'columns', proven: true };
  const goesDown = isAlphabetical || runsOn(left, right);

  const isLabel = isLabelSide(left, right);
  const strict = pairStarts(left, right, usual, false);
  // The text beside a label may show no other sign that an entry begins.
  const labels = isLabel ? pairLabels(left, right, usual) : null;
  const pairs = labels ?? (isLabel ? pairStarts(left, right, usual, true) : strict);
  const rightPairs = pairStarts(right, left, usual, false);
  const startsTogether = (pairs.length >= 2 || (labels?.length === 1 && labels[0]!.right > 0)) && (labels !== null || pairs.length === left.starts.length);
  const answersTogether = rightPairs.length >= 2 && rightPairs.length === right.starts.length;
  const rowPairs = startsTogether ? pairs : answersTogether ? rightPairs.map((pair) => ({ left: pair.right, right: pair.left })) : [];
  const tops = rowPairs.map((pair) => Math.min(left.lines[pair.left]!.box[1], right.lines[pair.right]!.box[1]));
  if (labels && labels[0]!.right > 0) tops.unshift(right.lines[0]!.box[1]);

  const gapAbove = ({ lines }: Side, index: number) => lines[index]!.box[1] - lines[index - 1]!.box[3];
  const waits = (list: readonly Pair[]) => list.filter((pair) => pair.left > 0 && pair.right > 0 &&
    Math.abs(gapAbove(left, pair.left) - gapAbove(right, pair.right)) > usual * 0.5).length;

  if (rowPairs.length === 0) {
    if (goesDown) return { read: 'columns', proven: true };
    if (numbers === 'across') return { read: 'doubt' };
    // Labels with room between them belong to something, even if they do not stand on its first line.
    if ((isLabel && left.lines.length >= 2 && hasHoles(left, right, usual)) ||
      (isLabelSide(right, left) && right.lines.length >= 2 && hasHoles(right, left, usual))) return { read: 'doubt' };
    const possible = Math.min(left.starts.length, right.starts.length) - 1;
    return strict.length - 1 >= Math.max(2, possible * 0.6) && waits(strict) >= 2 ? { read: 'doubt' } : { read: 'columns', proven: false };
  }

  const broken = rowPairs.filter((pair) => goesOnAt(left, pair.left, edges[0], leftUsual) || goesOnAt(right, pair.right, edges[1], rightUsual)).length;
  if (broken >= 2 && broken >= rowPairs.length * 0.25 && numbers !== 'across') return { read: 'columns', proven: goesDown };
  const goesAcross = numbers === 'across' || (hasTallCells && waits(rowPairs) > 0) || repeatsOpenings(left, right, rowPairs) ||
    (startsTogether && isLabel && ((labels && labels[0]!.right > 0) || hasHoles(left, right, usual) || left.lines.every(isKey))) ||
    isDrawnInRows(left, right, rowPairs);
  if (goesAcross && numbers !== 'across' && !repeatsOpenings(left, right, rowPairs)) {
    const through = readThrough(left, right, rowPairs, 'left', leftUsual) ?? readThrough(right, left, rowPairs, 'right', rightUsual);
    if (through) return through === 'columns' ? { read: 'columns', proven: false } : { read: 'doubt' };
  }
  if (goesAcross) return goesDown ? { read: 'doubt' } : { read: 'rows', tops };
  if (goesDown) return { read: 'columns', proven: true };
  if (rowPairs.length >= 3 && isDrawnInColumns(left, right)) return { read: 'columns', proven: true };
  // One paragraph beside another by chance is common, three in a row are not.
  if (!(startsTogether && answersTogether) && !isLabel) return rowPairs.length < 3 ? { read: 'columns', proven: false } : { read: 'doubt' };
  const cells = [...left.lines, ...right.lines];
  const isShort = left.starts.length === left.lines.length && right.starts.length === right.lines.length &&
    cells.reduce((total, { text }) => total + text.length, 0) / cells.length <= 40;
  return isShort ? { read: 'table' } : { read: 'doubt' };
}
