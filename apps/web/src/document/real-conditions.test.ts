// Conditions seen in real books, papers and forms. All text is written for these tests.
import { describe, expect, test } from 'vitest';
import type { GraphicRegion, NormBox, SourcePage, TextRun } from './model.ts';
import { box, column, expectComplete, inline, page, prose, run, texts, words } from './test-pages.ts';

const scan: GraphicRegion[] = [{ kind: 'image', bbox: [0, 0, 1, 1] }];
const warningsOf = (pages: SourcePage[]) => expectComplete(pages).coverage.map(({ warnings }) => warnings);

/** The same words as they stand in a file. */
const asDigital = ({ text, bbox, fontSize }: TextRun): TextRun => ({ text, bbox, fontSize, origin: 'digital' });

/** A justified scanned line: its words are spread to the right margin, with a wider space after a full stop. */
function justified(text: string, x: number, y: number, right: number, sentenceSpace = 1, options: Partial<TextRun> & { size?: number } = {}) {
  const parts = text.split(' ');
  const { size = 10 } = options;
  const letters = parts.join('').length * size * 0.5;
  const shares = parts.slice(0, -1).map((word) => /[.?]$/.test(word) ? sentenceSpace : 1);
  const space = (right - x - letters) / shares.reduce((sum, share) => sum + share, 0);
  let at = x;
  return parts.map((word, index) => {
    const placed = run(word, at, y, { origin: 'ocr', confidence: 93, ...options });
    at += word.length * size * 0.5 + space * (shares[index] ?? 0);
    return placed;
  });
}

const oldBook = [
  'The bridge was closed. Nobody had told the',
  'miller, who came down with two carts and a',
  'lame horse. He waited. The river went on as',
  'it always had, and the keeper went on with',
  'his soup. At noon the miller turned home.',
];

describe('lines of old books', () => {
  test('a wide space after a full stop does not divide the line', () => {
    const runs = oldBook.flatMap((line, index) => justified(line, 60, 100 + index * 14, 320, 3));
    const document = expectComplete([page(runs, { graphics: scan, unreadInk: [] })]);
    expect(texts(document)).toEqual([oldBook.join(' ')]);
    expect(document.coverage[0]!.warnings).toEqual([]);
  });

  test('a gutter that repeats over many lines divides them, however narrow it is', () => {
    const left = [...prose, ...prose, ...prose];
    const right = ['Below the mill the river', ...left.slice(1)];
    const document = expectComplete([page([...column(40, 100, left), ...column(202, 100, right)])]);
    expect(texts(document).join(' ')).toBe([...left, ...right].join(' '));
  });

  test('type and height of recognized words that vary a little are one size', () => {
    const runs = oldBook.flatMap((line, index) => justified(line, 60, 100 + index * 14, 320)
      .map((word, at): TextRun => ({ ...word, fontSize: word.fontSize * (1 + (at % 3 - 1) * 0.12), bbox: [word.bbox[0], word.bbox[1] + (at % 2) * 0.002, word.bbox[2], word.bbox[3]] })));
    expect(texts(expectComplete([page(runs, { graphics: scan, unreadInk: [] })]))).toEqual([oldBook.join(' ')]);
  });
});

describe('raised and lowered text', () => {
  test('a script far above its line stays in the line', () => {
    const document = expectComplete([page([
      run('The tower is 40 m', 60, 100), run('2', 146, 93, { size: 6 }), run('wide and the wall holds', 153, 100, { runWidth: 115 }),
      run('until the river rises again in the spring of the year', 60, 113, { runWidth: 215 }),
    ])]);
    expect(texts(document)).toHaveLength(1);
    expect(document.blocks[0]).toMatchObject({ type: 'paragraph' });
    expect(texts(document)[0]).toMatch(/^The tower is 40 m\s?2 wide and the wall holds until/);
  });

  test('bounds above each other keep the order from the left and do not become a formula', () => {
    const document = expectComplete([page([
      run('We measured a mass of 36', 60, 100), run('+5', 181, 95, { size: 6 }), run('-4', 181, 103.5, { size: 6 }), run('tons in all the northern', 192, 100),
      run('and wrote the number down before the wind had turned', 60, 114, { runWidth: 250 }),
    ])]);
    expect(texts(document)).toHaveLength(1);
    expect(texts(document)[0]).toMatch(/^We measured a mass of 36\s?\+5\s?-4 tons in all the northern and wrote/);
  });
});

describe('letters that do not say what they show', () => {
  const formulas = ['M ¼ 3', 'R ¼ 4 þ 5', 'the sum ðA þ BÞ of both', 'K ¼ ð2 þ 7Þ'];

  test('a font whose signs are named as other letters shows them as pictures', () => {
    const runs = formulas.flatMap((line, index) => words(line, 60, 100 + index * 30).map(asDigital).map((word): TextRun => ({
      ...word, fontName: /[¼þðÞ]/.test(word.text) ? 'AdvSigns' : 'Text',
    })));
    const document = expectComplete([page([...runs, ...column(60, 260)])]);
    expect(texts(document).join(' ')).not.toMatch(/[¼þðÞ]/);
    expect(document.blocks.some((block) => block.type === 'region') || inline(document).length > 0).toBe(true);
  });

  test('Icelandic words and fractions of a recipe are not such signs', () => {
    const lines = ['Það er gott veður við höfnina og þau', 'sigla yfir fjörðinn með ¼ kg af salti'];
    const document = expectComplete([page(lines.map((line, index) => run(line, 60, 100 + index * 13, { fontName: 'Text' })))]);
    expect(texts(document)).toEqual([lines.join(' ')]);
  });
});

describe('direction', () => {
  test('a short word that is higher than wide is upright when the file says so', () => {
    const narrow: TextRun = { text: 'I', origin: 'digital', fontSize: 1 / 60, bbox: box(60, 90, 63, 102) };
    expect(texts(expectComplete([page([narrow, ...column(60, 140)])]))[0]).toBe('I');
  });

  test('sideways digital text beside prose is not mixed with its lines', () => {
    const label: TextRun = { text: 'Rain', origin: 'digital', angle: 270, fontSize: 1 / 60, bbox: box(40, 100, 52, 122) };
    expect(texts(expectComplete([page([label, ...column(60, 100)])]))).toContain(prose.join(' '));
  });
});

describe('charts', () => {
  const plot: GraphicRegion = { kind: 'vector', bbox: box(80, 100, 320, 220) };
  const labels = [run('1990', 90, 232, { size: 7 }), run('2000', 180, 232, { size: 7 }), run('2010', 280, 232, { size: 7 })];

  test('the legend with its strokes, however long its names, stays with the chart', () => {
    const strokes: GraphicRegion[] = [246, 258].map((y) => ({ kind: 'vector', bbox: box(90, y - 3.2, 106, y - 2.6) }));
    const names = ['Harvest of the orchards along the northern shore', 'Harvest of the orchards behind the old sea wall'];
    const document = expectComplete([page([
      ...labels, ...names.map((name, index) => run(name, 110, 246 + index * 12, { size: 8 })), ...column(60, 300),
    ], { graphics: [plot, ...strokes] })]);
    expect(texts(document)).toHaveLength(2);
    expect(texts(document)[0]).toMatch(/^\[figure\]/);
    expect(texts(document)[0]).toContain(names[0]);
    expect(texts(document)[1]).toBe(prose.join(' '));
    expect(document.coverage[0]!.omittedGraphics).toBeUndefined();
  });

  test('a caption gathers the panels and titles above it into one figure', () => {
    const panels: GraphicRegion[] = [[80, 190], [210, 320]].map(([x0, x1]) => ({ kind: 'vector', bbox: box(x0!, 100, x1!, 200) }));
    const document = expectComplete([page([
      ...column(60, 40), run('North shore', 110, 95, { size: 8 }), run('South shore', 240, 95, { size: 8 }),
      run('Figure 4. Harvest on both shores.', 80, 218, { size: 8 }), ...column(60, 260),
    ], { graphics: panels })]);
    expect(document.blocks.filter(({ type }) => type === 'region')).toHaveLength(1);
    expect(texts(document)[1]).toMatch(/^\[figure\] .*North shore.*South shore/s);
    expect(document.blocks).toHaveLength(4);
  });

  test('a sentence that begins with the name of a figure is no caption', () => {
    const lines = ['Figure 4 shows how the harvest fell on both', 'shores while the price of the fruit went up.'];
    const document = expectComplete([page([...labels, ...lines.map((line, index) => run(line, 60, 262 + index * 13))], { graphics: [plot] })]);
    expect(document.blocks.at(-1)).toMatchObject({ type: 'paragraph', text: lines.join(' ') });
  });
});

describe('order', () => {
  test('numbered recitals under a centred heading are read one after the other', () => {
    const recital = (number: number, y: number) => [run(`(${number})`, 40, y), ...column(75, y, prose)];
    const document = expectComplete([page([run('THE HARBOUR COUNCIL', 150, 60), ...recital(17, 90), ...recital(18, 140), ...recital(19, 190)])]);
    expect(texts(document).join(' ').match(/\(\d+\)/g)).toEqual(['(17)', '(18)', '(19)']);
    expect(texts(document).join(' ').replace(/\s?\(\d+\)/g, '')).toBe(['THE HARBOUR COUNCIL', ...prose, ...prose, ...prose].join(' '));
    expect(document.coverage[0]!.warnings).toEqual([]);
  });

  test('columns of a scan that stand as close as words are told apart', () => {
    const left = [...oldBook, ...oldBook];
    const right = [...oldBook.slice(2), ...oldBook, ...oldBook.slice(0, 2)];
    // As recognition read them: from one column into the next, line by line.
    const runs = left.flatMap((line, index) => [...justified(line, 20, 100 + index * 14, 195, 1, { size: 7 }), ...justified(right[index]!, 201, 100 + index * 14, 376, 1, { size: 7 })]);
    const document = expectComplete([page(runs, { graphics: scan, unreadInk: [] })]);
    expect(texts(document).join(' ')).toBe([...left, ...right].join(' '));
  });

  test('a column that begins inside a sentence after another one ended is reported', () => {
    const left = [...prose, ...prose];
    const right = ['until the river had fallen and the boats came back', ...left.slice(1)];
    expect(warningsOf([page([...column(40, 100, left), ...column(220, 100, right)])])).toEqual([['uncertain-order']]);
    expect(warningsOf([page([...column(40, 100, left.slice(0, 5)), ...column(220, 100, right)])])).toEqual([[]]);
  });

  test('a picture between two columns does not cut them into halves', () => {
    const lines = [...prose, ...prose, ...prose];
    const document = expectComplete([page([...column(30, 100, lines), ...column(220, 100, ['Below the mill the river', ...lines.slice(1)])],
      { graphics: [{ kind: 'image', bbox: box(150, 260, 250, 320) }] })]);
    expect(texts(document).join(' ')).toContain(lines.join(' '));
  });
});

describe('text layers of scans', () => {
  const hidden: GraphicRegion[] = [{ kind: 'image', bbox: [0, 0, 1, 1], hiddenText: true }];

  test('they are treated and reported as recognized text', () => {
    const runs = oldBook.flatMap((line, index) => justified(line, 60, 100 + index * 14, 320, 3).map(asDigital));
    const document = expectComplete([page(runs, { graphics: hidden, unreadInk: [] })]);
    expect(texts(document)).toEqual([oldBook.join(' ')]);
    expect(document.blocks[0]).toMatchObject({ origin: 'ocr' });
  });
});

describe('letters that Acrobat redrew from a scan', () => {
  test('they are recognized text although they can be seen', () => {
    const runs = oldBook.flatMap((line, index) => justified(line, 60, 100 + index * 14, 320).map((word): TextRun => ({ ...asDigital(word), fontName: 'Fd12345' })));
    expect(expectComplete([page(runs, { graphics: scan, unreadInk: [] })]).blocks).toMatchObject([{ type: 'paragraph', origin: 'ocr', text: oldBook.join(' ') }]);
  });
});

describe('frames and rules', () => {
  test('rules above and below prose are not the frame of a table', () => {
    const rules: GraphicRegion[] = [80, 300].map((y) => ({ kind: 'vector', bbox: box(40, y, 360, y + 1) }));
    const left = [...prose, ...prose, ...prose, ...prose];
    const right = ['Below the mill the river', ...left.slice(1)];
    const document = expectComplete([page([...column(40, 100, left), ...column(210, 100, right)], { graphics: rules })]);
    expect(document.blocks.some(({ type }) => type === 'region')).toBe(false);
    expect(texts(document).join(' ')).toBe([...left, ...right].join(' '));
  });

  test('a picture that holds much prose is reported', () => {
    const lines = Array.from({ length: 5 }, () => prose).flat();
    const document = expectComplete([page([...column(60, 100, lines), ...column(60, 500)],
      { graphics: [{ kind: 'image', bbox: box(50, 80, 300, 300) }], warnings: [] })]);
    const pictured = document.blocks.some((block) => block.type === 'region' && block.extractedText.length > 300);
    expect(document.coverage[0]!.warnings.includes('prose-in-picture')).toBe(pictured);
  });
});

describe('forms', () => {
  test('a page with many fields is one picture with one notice', () => {
    const labels = Array.from({ length: 14 }, (_, index) => run(`${index + 1} Name of the vessel`, 40, 60 + index * 36));
    const entries = labels.map(({ bbox }): { bbox: NormBox } => ({ bbox: [0.5, bbox[1], 0.9, bbox[3]] }));
    const document = expectComplete([page(labels, { entries, warnings: ['annotations-not-in-text'] })]);
    expect(document.blocks).toMatchObject([{ type: 'region', kind: 'page' }]);
    expect(document.coverage[0]!.warnings).toEqual(['annotations-not-in-text']);
  });
});

describe('headers of long books', () => {
  const names = ['Adler', 'Brook', 'Clay', 'Dorn', 'Eck', 'Fern'];
  const body = (index: number) => column(60, 100, [
    `which ${names[index]!} carried across the wide grey river to`, `the quay where ${names[index]!} waited for the evening boat`, `and ${names[index]!} knew nothing of the letter in the`,
  ]);
  const left = (pages: SourcePage[]) => expectComplete(pages).coverage.map(({ excluded }) => excluded.map(({ text }) => text));

  test('numbers of the form 44/144 are page numbers', () => {
    expect(left(Array.from({ length: 5 }, (_, pageIndex) => page([...body(pageIndex), run(`${pageIndex + 44}/144`, 300, 580, { size: 7 })], { pageIndex }))))
      .toEqual([44, 45, 46, 47, 48].map((number) => [`${number}/144`]));
  });

  test('a language mark at the top of every page leaves the text', () => {
    const pages = Array.from({ length: 6 }, (_, pageIndex) => page([run('EN', 340, 40, { size: 12, bold: true }), ...body(pageIndex)], { pageIndex }));
    expect(left(pages)).toEqual(Array(6).fill(['EN']));
  });

  test('numbers that count the pages of a chapter are page numbers', () => {
    const pages = Array.from({ length: 6 }, (_, pageIndex) => page([
      ...body(pageIndex), run(pageIndex < 4 ? `7-${pageIndex + 1}` : `8-${pageIndex - 3}`, 60, 580, { size: 7 }),
    ], { pageIndex }));
    expect(left(pages)).toEqual(['7-1', '7-2', '7-3', '7-4', '8-1', '8-2'].map((number) => [number]));
  });

  test('letters in the margin that return on every page do not stand in the lines beside them', () => {
    const pages = Array.from({ length: 6 }, (_, pageIndex) => page([...body(pageIndex), run('(C)', 212, 113, { size: 7 })], { pageIndex }));
    expect(left(pages)).toEqual(Array(6).fill(['(C)']));
  });

  test('a second header line close to the text, and wide margins above it, are no obstacle', () => {
    const pages = Array.from({ length: 12 }, (_, pageIndex) => page([
      run('Report of the harbour council', 100, 90, { size: 7 }), run('Opinion of the clerk', 100, 103, { size: 7 }),
      ...body(pageIndex % 6).map((line): TextRun => ({ ...line, bbox: [line.bbox[0], line.bbox[1] + 17 / 600, line.bbox[2], line.bbox[3] + 17 / 600] })),
    ], { pageIndex }));
    expect(left(pages)[5]).toEqual(['Report of the harbour council', 'Opinion of the clerk']);
  });

  test('a page number with an unreadable digit leaves with the others and does not raise a warning', () => {
    const pages = Array.from({ length: 6 }, (_, pageIndex) => page([
      ...body(pageIndex), run(pageIndex === 3 ? '1\uFFFD' : String(pageIndex + 12), 195, 580, { size: 7 }),
    ], { pageIndex }));
    expect(left(pages)[3]).toHaveLength(1);
    expect(warningsOf(pages)).toEqual(Array(6).fill([]));
  });
});

describe('size and hanging lines', () => {
  test('the many small words of a table do not decide what a heading is', () => {
    const cells = Array.from({ length: 30 }, (_, row) => [0, 1, 2, 3].map((side) => run(String(row * 40 + side * 7), 60 + side * 60, 230 + row * 11, { size: 5 }))).flat();
    const document = expectComplete([page([...prose.map((line, index) => run(line, 60, 100 + index * 14)), ...[...prose].map((line, index) => run(line, 60, 142 + index * 14)), ...cells],
      { graphics: [{ kind: 'vector', bbox: box(50, 215, 320, 565) }] })]);
    expect(document.blocks[0]).toMatchObject({ type: 'paragraph', text: [...prose, ...prose].join(' ') });
  });

  test.each([3, 14])('bullets drawn after the whole text stand in front of their items, %i points away', (gap) => {
    const items = ['Light the lamp', 'Close the northern door', 'Count the boats', 'Write down the names'];
    const document = expectComplete([page([
      ...items.map((item, index) => run(item, 80, 100 + index * 16)), ...items.map((_, index) => run('•', 75 - gap, 100 + index * 16)),
    ])]);
    expect(texts(document)).toEqual(items.map((item) => `• ${item}`));
  });

  test('a number in a column of its own stays with its text, and a date does not begin an item', () => {
    const entries = ['Ferries that leave before the fog has lifted', 'Lamps', 'Boats that stay in the harbour until the'];
    const document = expectComplete([page([
      ...entries.flatMap((entry, index) => [run(`(${index + 1})`, 60, 100 + index * 13), run(entry, 85, 100 + index * 13)]),
      run('21. May of the next year', 85, 139),
    ])]);
    expect(texts(document)).toEqual([`(1) ${entries[0]}`, '(2) Lamps', `(3) ${entries[2]} 21. May of the next year`]);
  });

  test('page numbers beside a header are left out, also on the left', () => {
    const lines = [...prose, 'The clerk wrote the names of all of them into the book of', 'the harbour and closed it. The river went on as it always'];
    const pages = Array.from({ length: 5 }, (_, pageIndex) => page([
      run(String(pageIndex + 8), 60, 40), run('Harbour rules', 280, 40, { size: 8 }),
      ...lines.map((line, index) => run(`${line.slice(0, 40)} ${pageIndex}${index}`, 60, 90 + index * 14)),
    ], { pageIndex }));
    for (const { excluded } of expectComplete(pages).coverage) expect(excluded).toHaveLength(2);
  });

  test('entries whose later lines are indented are one paragraph each', () => {
    const entry = (name: string, y: number) => [run(`${name}, The keeper of the lamp and the northern`, 60, y), run('door, who wrote down the names of all', 72, y + 12), run('passengers.', 72, y + 24)];
    const names = ['Adler', 'Brook', 'Clay', 'Dorn', 'Eck'];
    const document = expectComplete([page(names.flatMap((name, index) => entry(name, 80 + index * 36)))]);
    expect(texts(document)).toEqual(names.map((name) => `${name}, The keeper of the lamp and the northern door, who wrote down the names of all passengers.`));
  });

  test('entries of a contents page end with their page number', () => {
    const chapters = [['The Ferry', '7'], ['The Miller and His Horse', '19'], ['Fog', '33'], ['What the Clerk Wrote', '41']];
    const document = expectComplete([page(chapters.flatMap(([title, number], index) => {
      const y = 100 + index * 14;
      const from = 60 + title!.length * 5;
      return [run(title!, 60, y), run('.'.repeat(Math.floor((300 - from) / 5)), from, y), run(number!, 305, y)];
    }))]);
    expect(texts(document)).toHaveLength(4);
  });
});

describe('tall formulas', () => {
  test('what stands above and below a bar stays in the picture of the formula', () => {
    const document = expectComplete([page([
      ...prose.map((line, index) => run(line, 60, 100 + index * 14)),
      run('Q =', 120, 170), run('load × (keel − mast)', 145, 163), run('(1)', 290, 170),
      run('load × (keel + mast)', 145, 176),
      ...prose.map((line, index) => run(line, 60, 210 + index * 14)),
    ])]);
    expect(document.blocks.map((block) => block.type === 'region' ? block.kind : block.text)).toEqual([prose.join(' '), 'equation', prose.join(' ')]);
  });
});

describe('slides', () => {
  test('pages with a few words around a picture are shown whole', () => {
    const slides = Array.from({ length: 6 }, (_, pageIndex) => page([
      run(`Harbour plan, part ${pageIndex + 1}`, 60, 80, { size: 24 }), run('Deeper channel', 80, 180, { size: 16 }), run('New lamps', 80, 220, { size: 16 }), run('Fewer boats', 80, 260, { size: 16 }),
    ], { pageIndex, width: 960, height: 540, graphics: [{ kind: 'image', bbox: box(220, 150, 360, 400) }] }));
    expect(expectComplete(slides).blocks.map((block) => block.type === 'region' && block.kind)).toEqual(Array(6).fill('page'));
  });
});

describe('words divided at the end of a line', () => {
  test('German words join without a hyphen, and a hanging one keeps it', () => {
    const lines = ['Die Fähre fuhr ab, bevor der Nebel sich über dem Was-', 'ser gehoben hatte, und niemand auf der Brücke wusste, wie viele', 'Leute mitgefahren waren. Die Hafen- und', 'Zollbeamten schwiegen.'];
    const document = expectComplete([page(lines.map((line, index) => run(line, 40, 100 + index * 13, { runWidth: 300 })))]);
    expect(texts(document).join(' ')).toContain('über dem Wasser gehoben');
    expect(texts(document).join(' ')).toContain('Hafen- und Zollbeamten');
  });
});
