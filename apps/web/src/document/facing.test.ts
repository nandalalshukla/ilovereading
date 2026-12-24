import { describe, expect, test } from 'vitest';
import { readFacing } from './facing.ts';
import type { Line } from './facing.ts';

const pitch = 12;

type Entry = string | readonly string[];

/**
 * Lines of ten-point type from entries of one or more lines. Every entry starts on the given
 * row. `drawn` is the position of the first line in the file, and recognized text has none.
 */
function side(entries: readonly Entry[], rows: readonly number[], { drawn, width = 5 }: { drawn?: number; width?: number } = {}): Line[] {
  let at = drawn;
  return entries.flatMap((entry, index) => (typeof entry === 'string' ? [entry] : entry).map((text, line) => {
    const y = (rows[index]! + line) * pitch;
    return { box: [0, y, text.length * width, y + 10], size: 10, text, bold: false, drawn: at === undefined ? [] : [at++] };
  }));
}

const edges = (left: readonly Line[], right: readonly Line[]) =>
  [left, right].map((lines) => Math.max(...lines.map(({ box }) => box[2]))) as [number, number];
const read = (left: Line[], right: Line[]) => readFacing(left, right, edges(left, right));

const paragraph = [
  'The ferry left before the fog had lifted from', 'the water, and nobody on the quay could say', 'how many people it had carried that morning',
];
const answer = [
  'a man in a yellow coat was writing the names', 'of the passengers in a book with a red cover', 'while the lamps on the pier were going out.',
];

describe('two sides that are columns', () => {
  test('a sentence that goes on at the top of the right side proves it', () => {
    expect(read(side([paragraph], [0]), side([answer, 'Nobody asked for it.'], [0, 4]))).toEqual({ read: 'columns', proven: true });
  });

  test('numbers that go down the left side and on at the right prove it', () => {
    const left = side(['1. Where was the ferry going that day?', '2. Who stood on the quay in the fog?', '3. What was the colour of the coat?'], [0, 2, 4]);
    const right = side(['4. How many lamps were on the pier then?', '5. What did the man write in his book?', '6. When did the last passenger leave?'], [0, 2, 4]);
    expect(read(left, right)).toEqual({ read: 'columns', proven: true });
  });

  test('a list that goes on alphabetically proves it', () => {
    const left = side(['Anchor, 12', 'Bilge, 4', 'Capstan, 31', 'Davit, 8'], [0, 1, 2, 3]);
    const right = side(['Fender, 9', 'Galley, 17', 'Hawser, 22', 'Jib, 3'], [0, 1, 2, 3]);
    expect(read(left, right)).toEqual({ read: 'columns', proven: true });
  });

  const remarks = ['Nobody had seen the ferry since the storm came.', 'It was painted green in the spring of that year.', 'The lamps were bought from a man in the next town.'];
  const replies = ['Most of the passengers had left their coats behind.', 'There is still a red book in the drawer upstairs.', 'All of it was sold when the harbour was closed.'];

  test('a file that draws all of the left side first shows it', () => {
    const rows = [0, 2, 4];
    expect(read(side(remarks, rows, { drawn: 0 }), side(replies, rows, { drawn: 3 }))).toEqual({ read: 'columns', proven: true });
    expect(read(side(remarks, rows), side(replies, rows))).toEqual({ read: 'doubt' });
  });

  test('a list that runs on evenly beside spaced paragraphs is a column', () => {
    const list = side(['Oars', 'Rope', 'Tar', 'Two lamps', 'Nets', 'A red book', 'Sails', 'Salt', 'A coat', 'Planks', 'Nails', 'Chalk'], Array.from({ length: 12 }, (_, row) => row), { drawn: 20 });
    const text = side([[paragraph[0]!, paragraph[1]!, 'and it was gone.'], [answer[0]!, answer[1]!, 'and shut it.'], [paragraph[0]!, answer[2]!]], [0, 4, 8]);
    expect(read(text, list)).toEqual({ read: 'columns', proven: false });
  });

  test('sentences that go on through the rows are prose beside a list, not its cells', () => {
    const list = side(['Two lamps', 'One red book', 'Salt', 'Four oars', 'Tar'], [0, 1, 2, 3, 4]);
    const prose = side([[paragraph[0]!, paragraph[1]!, answer[1]!, 'from the quay beside the lamps and the ropes', answer[2]!]], [0]);
    expect(read(list, prose)).toEqual({ read: 'columns', proven: false });
    // Whole sentences are the text of each label.
    const cells = side([paragraph[0]!, 'Nobody could say how many had left already.', 'It was a yellow coat with a book in a pocket.', 'The lamps on the pier were already out then.', 'And no one wrote down when that had happened.'], [0, 1, 2, 3, 4]);
    expect(read(list, cells)).not.toMatchObject({ read: 'columns' });
  });
});

describe('two sides that are rows', () => {
  test('cells that wait for each other are read across', () => {
    const left = side([[...paragraph, 'and.'], ['The second clause is much shorter than that.']], [0, 5]);
    const right = side([[answer[0]!, 'and.'], [answer[2]!, 'And no one wrote down when that had happened.', 'or why.']], [0, 5]);
    expect(read(left, right)).toMatchObject({ read: 'rows', tops: [0, 5 * pitch] });
  });

  test('the same numbers on both sides belong to a text and its counterpart', () => {
    const left = side(['1. The tenant pays the rent on the first day.', '2. The tenant keeps the roof of the mill dry.', '3. The tenant may not sell any of the lamps.'], [0, 2, 4]);
    const right = side(['1. The rent is to be paid by the tenant monthly.', '2. The roof is to be kept dry by the owner now.', '3. The lamps may be sold with the owner present.'], [0, 2, 4]);
    expect(read(left, right)).toMatchObject({ read: 'rows' });
  });

  test('numbers that count across are read across', () => {
    const left = side(['1. Where was the ferry going?', '3. Who stood on the quay?', '5. What colour was the coat?'], [0, 2, 4]);
    const right = side(['2. How many lamps were lit?', '4. What was in the book?', '6. When did they all leave?'], [0, 2, 4]);
    expect(read(left, right)).toMatchObject({ read: 'rows' });
  });

  test('a question above its answers does not hide how they count', () => {
    const left = side(['1. Where was the ferry going?', 'A. To the harbour', 'C. To the island'], [0, 2, 3]);
    const right = side(['B. To the mill', 'D. Nobody knew'], [2, 3]);
    expect(read(left, right)).toMatchObject({ read: 'rows', tops: [2 * pitch, 3 * pitch] });
  });

  test('old and new versions of a rule are read across', () => {
    const left = side(['OLD The lamp is lit at eight in the evening.', 'OLD The gate is shut when the ferry has left.'], [0, 3]);
    const right = side(['NEW The lamp is lit when the sun has gone down.', 'NEW The gate stays open until the last passenger.'], [0, 3]);
    expect(read(left, right)).toMatchObject({ read: 'rows' });
  });

  test('a file that draws the cells row by row shows it', () => {
    const cells = ['The keeper looks after the lamp and\nthe glass above the northern door.', 'The clerk writes the names of all who\npass and shuts the book at night.'].map((cell) => cell.split('\n'));
    const others = ['The pilot knows the sand banks and the\ntimes of the tide by heart.', 'The cook has the key to the cellar and\nto the room where the salt is.'].map((cell) => cell.split('\n'));
    const at = (cell: string[], row: number, drawn: number) => side([cell], [row], { drawn });
    const left = [...at(cells[0]!, 0, 0), ...at(cells[1]!, 3, 4)];
    const right = [...at(others[0]!, 0, 2), ...at(others[1]!, 3, 6)];
    expect(read(left, right)).toMatchObject({ read: 'rows' });
    const byLine = left.map((line, index) => ({ ...line, drawn: [index * 2] }));
    expect(read(byLine, right.map((line, index) => ({ ...line, drawn: [index * 2 + 1] })))).not.toMatchObject({ read: 'rows' });
  });
});

describe('two sides that could be either', () => {
  test('one entry on each side reads the same both ways', () => {
    expect(read(side([paragraph], [0]), side([answer.map((line) => `X${line}`)], [0]))).toEqual({ read: 'either' });
  });

  test('short cells in line with each other are a table', () => {
    expect(read(side(['Lamps', 'Oars', 'Salt'], [0, 1, 2]), side(['Eleven', 'None', 'Two bags'], [0, 1, 2]))).toEqual({ read: 'table' });
  });

  test('labels that do not stand on the first line of their text are in doubt', () => {
    const left = side(['Keeper', 'Clerk'], [1.5, 5.5]);
    const right = side([[...paragraph, 'and.'], [...answer, 'Yes.']], [0, 4]);
    expect(read(left, right)).toEqual({ read: 'doubt' });
  });

  test('signs for both ways are a doubt', () => {
    const left = side([[...paragraph, 'and.'], [paragraph[0]!, 'the quay']], [0, 5]);
    const right = side([['on the pier.', 'and.'], [answer[2]!, 'And no one wrote down when that had happened.', 'or why.']], [0, 5]);
    expect(read(left, right)).toEqual({ read: 'doubt' });
  });
});
