import { describe, expect, test } from 'vitest';
import { looksGarbled } from './extract-page.ts';
import type { Block, GraphicRegion, NormBox, ReflowDocument, SourcePage, TextRun } from './model.ts';
import { reconstruct } from './reconstruct.ts';
import { buildVocabulary, joinsWithoutHyphen, normalizeText } from './text.ts';

const [width, height] = [400, 600];

function run(text: string, x: number, y: number, options: Partial<TextRun> & { size?: number; runWidth?: number } = {}): TextRun {
  const { size = 10, runWidth = text.length * size * 0.5, ...rest } = options;
  return {
    text, origin: 'digital', fontSize: size / height,
    bbox: [x / width, (y - size * 0.8) / height, (x + runWidth) / width, (y + size * 0.2) / height],
    ...rest,
  };
}

function page(runs: TextRun[], options: Partial<SourcePage> = {}): SourcePage {
  return { pageIndex: 0, width, height, runs, graphics: [], warnings: [], ...options };
}

const words = (text: string, x: number, y: number, options: Partial<TextRun> & { size?: number } = {}) => {
  const { size = 10 } = options;
  let at = x;
  return text.split(' ').map((word) => {
    const placed = run(word, at, y, { origin: 'ocr', confidence: 91, ...options });
    at += (word.length + 1) * size * 0.5;
    return placed;
  });
};

const box = (x0: number, y0: number, x1: number, y1: number): NormBox => [x0 / width, y0 / height, x1 / width, y1 / height];
const text = (block: Block) => block.type === 'region' ? `[${block.kind}] ${block.extractedText}` : block.text;
const texts = (document: ReflowDocument) => document.blocks.map(text);

const inline = (document: ReflowDocument) => document.blocks.flatMap((block) =>
  block.type === 'region' ? [] : (block.inlineRegions ?? []).map(({ kind, at }) => [kind, at]));

function expectComplete(pages: SourcePage[]) {
  const document = reconstruct(pages);
  for (const [index, entry] of document.coverage.entries()) {
    expect(entry.totalRuns).toBe(pages[index]!.runs.length);
    expect(entry.inBlocks + entry.inRegions + entry.excluded.length).toBe(entry.totalRuns);
  }
  for (const block of document.blocks) {
    if (block.type === 'region') continue;
    expect(block.sources[0]!.start).toBe(0);
    expect(block.sources.at(-1)!.end).toBe(block.text.length);
  }
  return document;
}

const prose = [
  'The ferry left before the fog had lifted from the',
  'water, and nobody on the quay could say how many',
  'passengers it carried or which way it had turned.',
];
const column = (x: number, y: number, lines = prose) => lines.map((line, index) => run(line, x, y + index * 13, { runWidth: 150, size: 7 }));

describe('sparse pages', () => {
  test('a blank page has no blocks and an empty ledger', () => {
    const document = expectComplete([page([])]);
    expect(document.blocks).toEqual([]);
    expect(document.coverage).toEqual([{ pageIndex: 0, totalRuns: 0, inBlocks: 0, inRegions: 0, excluded: [], warnings: [] }]);
  });

  test('an unread scan is shown as the page itself', () => {
    const document = expectComplete([page([], { graphics: [{ kind: 'image', bbox: [0, 0, 1, 1] }], warnings: ['ocr-required'] })]);
    expect(texts(document)).toEqual(['[page] ']);
    expect(document.coverage[0]!.warnings).toEqual(['ocr-required']);
  });

  test('a title page and a single line are kept', () => {
    const document = expectComplete([
      page([run('The Long Ferry', 120, 200, { size: 22 })]),
      page(column(60, 100), { pageIndex: 1 }),
      page([run('For everyone who missed it.', 100, 300)], { pageIndex: 2 }),
    ]);
    expect(texts(document)).toEqual(['The Long Ferry', prose.join(' '), 'For everyone who missed it.']);
    expect(document.blocks[0]!.type).toBe('heading');
  });
});

describe('unusual runs', () => {
  test('text painted twice appears once and both runs are counted', () => {
    const document = expectComplete([page([run('Bold by overprinting', 60, 100), run('Bold by overprinting', 60.4, 100)])]);
    expect(texts(document)).toEqual(['Bold by overprinting']);
    expect(document.coverage[0]!.inBlocks).toBe(2);
  });

  test('different text at the same position is all preserved', () => {
    const document = expectComplete([page([run('First layer of words', 60, 100), run('Second set', 80, 101)])]);
    expect(texts(document).join(' ')).toContain('First layer of words');
    expect(texts(document).join(' ')).toContain('Second set');
  });

  test('invisible and blank runs are counted without creating text', () => {
    const document = expectComplete([page([run(' ', 60, 100), run('\u200B', 60, 200), run('Seen', 60, 300)])]);
    expect(texts(document)).toEqual(['Seen']);
  });

  test('right-to-left text is preserved in visual reading order with a warning', () => {
    const document = expectComplete([page([run('שלום', 200, 100), run('עולם', 170, 100)])]);
    expect(texts(document)).toEqual(['שלום עולם']);
    expect(document.coverage[0]!.warnings).toContain('uncertain-order');
  });

  test('a sideways margin stamp does not interrupt the page', () => {
    const stamp: TextRun = { text: 'Preprint 2041', origin: 'digital', fontSize: 10 / height, bbox: box(10, 200, 22, 290) };
    const document = expectComplete([page([stamp, ...column(60, 100)])]);
    expect(texts(document)).toEqual([prose.join(' '), '[unknown] Preprint 2041']);
  });
});

describe('uncertain pages', () => {
  test.each(['possible-garbled-text', 'text-truncated', 'text-unreadable'] as const)('%s keeps the page as a picture', (warning) => {
    const document = expectComplete([page(column(60, 100), { warnings: [warning] })]);
    expect(document.blocks).toHaveLength(1);
    expect(document.blocks[0]).toMatchObject({ type: 'region', kind: 'page', sources: [{ bbox: [0, 0, 1, 1], start: 0, end: 0 }] });
    expect(document.coverage[0]!.warnings).toEqual([warning]);
  });

  test('side-by-side text that is neither columns nor a table stays a picture with a warning', () => {
    const remarks = ['Sail', 'then a loose remark', 'Oars', 'which nobody wrote', 'Rope', 'on the harbour wall', 'Tar', 'in some other hand', 'Nets', 'about the old boats', 'Salt', 'and their owners'];
    const rows = [0, 1, 2, 3, 4, 5].flatMap((row) => [
      run(remarks[row * 2]!, 40 + row * 23, 100 + row * 14, { runWidth: 60 }),
      run(remarks[row * 2 + 1]!, 230 - row * 9, 100 + row * 14, { runWidth: 90 }),
    ]);
    const document = expectComplete([page([...rows, ...column(60, 300)])]);
    expect(document.blocks[0]).toMatchObject({ type: 'region', kind: 'unknown' });
    expect(texts(document).slice(1).join(' ')).not.toMatch(/Sail|harbour wall/);
    expect(document.coverage[0]!.warnings).toEqual(['uncertain-order']);
  });

  test('ten loose columns of uneven rows can be divided in too many ways, so the page stays a picture', () => {
    let seed = 90;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const runs = Array.from({ length: 10 }, (_, side) => {
      let y = 20 + random() * 10;
      return Array.from({ length: 20 }, () => {
        y += 28 * (0.8 + random() * 0.4);
        return random() < 0.4 ? [] : [run('abcdefgh'.slice(Math.floor(random() * 3)).slice(0, 6), 10 + side * 38, y, { size: 5, runWidth: 15 * (0.6 + random() * 0.5) })];
      });
    }).flat(2);
    const document = expectComplete([page(runs)]);
    expect(document.blocks).toMatchObject([{ type: 'region', kind: 'page' }]);
    expect(document.coverage[0]!.warnings).toEqual(['uncertain-order']);
  });

  test('sideways text whose direction cannot be established falls back', () => {
    const tall: TextRun = { text: 'Which way is up', origin: 'digital', fontSize: 10 / height, bbox: box(100, 100, 112, 200) };
    const document = expectComplete([page([tall])]);
    expect(texts(document)).toEqual(['[page] Which way is up']);
    expect(document.coverage[0]!.warnings).toEqual(['uncertain-order']);
  });
});

describe('structure', () => {
  test('columns are read one after the other below a spanning title', () => {
    const right = ['A second boat waited at the end of the pier with', 'its lamps already lit, and a man in a yellow coat', 'was writing the names of the passengers in a book.'];
    const rows = [0, 1, 2].flatMap((index) => [column(40, 120)[index]!, column(215, 120, right)[index]!]);
    const document = expectComplete([page([run('Departures and Arrivals at the Old Pier', 60, 80, { size: 16, runWidth: 280 }), ...rows])]);
    expect(texts(document)).toEqual(['Departures and Arrivals at the Old Pier', prose.join(' '), right.join(' ')]);
  });

  test('the last line of a column stands alone at the top of the next one', () => {
    const lines = [...prose, 'The lamps on the pier were lit all night, and in', 'the morning the clerk walked out to put them out', 'one after the other, and he counted all of the'];
    const document = expectComplete([page([...column(40, 120, lines), run('boats that had not come back.', 215, 120, { size: 7, runWidth: 90 })])]);
    expect(texts(document)).toEqual([`${lines.join(' ')} boats that had not come back.`]);
  });

  test('a title and a line above a picture on each side are the heads of two columns', () => {
    const heads = [['The lamp', 'It was lit at night.'], ['The boat', 'It was painted green.']];
    const runs = heads.flatMap(([title, line], side) => [run(title!, 40 + side * 180, 100, { bold: true }), run(line!, 40 + side * 180, 114)]);
    const pictures = [40, 220].map((x): GraphicRegion => ({ kind: 'image', bbox: box(x, 130, x + 140, 260) }));
    expect(texts(expectComplete([page(runs, { graphics: pictures })])))
      .toEqual(['The lamp', 'It was lit at night.', '[figure] ', 'The boat', 'It was painted green.', '[figure] ']);
  });

  test('numbered chapter openings are not mistaken for running headers', () => {
    const pages = [1, 2, 3].map((number, index) => page(
      [run(`Chapter ${number}`, 150, 50, { size: 10 }), ...column(60, 120)], { pageIndex: index * 5 },
    ));
    const document = expectComplete(pages);
    expect(document.coverage.flatMap(({ excluded }) => excluded)).toEqual([]);
    expect(texts(document).filter((value) => value.startsWith('Chapter'))).toHaveLength(3);
  });

  test('running headers and roman page numbers leave the text but stay in the ledger', () => {
    const pages = ['iv', 'v', 'vi'].map((number, pageIndex) => page([
      run('The Long Ferry', 150, 40, { size: 6 }), ...column(60, 100), run(number, 195, 570, { size: 6 }),
    ], { pageIndex }));
    const document = expectComplete(pages);
    expect(document.coverage[1]!.excluded.map(({ text: value, reason }) => [value, reason]))
      .toEqual([['The Long Ferry', 'running-header'], ['v', 'page-number']]);
    expect(texts(document).join(' ')).not.toContain('Long Ferry');
  });

  test('a drop capital rejoins its word', () => {
    const document = expectComplete([page([
      run('T', 60, 122, { size: 30, runWidth: 20 }), run('he ferry left before the fog had lifted at', 82, 100, { runWidth: 208 }),
      run('last, and nobody on the quay could say how', 82, 113, { runWidth: 208 }),
      run('many passengers it carried or which way it had', 60, 126, { runWidth: 230 }), run('turned.', 60, 139),
    ])]);
    expect(texts(document)).toEqual(['The ferry left before the fog had lifted at last, and nobody on the quay could say how many passengers it carried or which way it had turned.']);
  });

  test('a grid keeps its cells inside the region only', () => {
    const cells = [['Port', 'Boats'], ['North', '12'], ['South', '7']].flatMap(([a, b], row) => [run(a!, 70, 120 + row * 20), run(b!, 160, 120 + row * 20)]);
    const graphics: GraphicRegion[] = [{ kind: 'vector', bbox: box(60, 105, 240, 168) }];
    const document = expectComplete([page([...cells, ...column(60, 220)], { graphics })]);
    expect(texts(document)).toEqual(['[table] Port\tBoats\nNorth\t12\nSouth\t7', prose.join(' ')]);
  });
});

describe('recognized text', () => {
  const scan: GraphicRegion[] = [{ kind: 'image', bbox: [0, 0, 1, 1] }];
  const lines = ['the ferry left before the fog had lifted from', 'the water and nobody on the quay could say'];

  test('words on a scanned page become prose with their confidence', () => {
    const runs = lines.flatMap((line, index) => words(line, 60, 100 + index * 14));
    const document = expectComplete([page(runs, { graphics: scan, unreadInk: [], warnings: ['ocr-required'] })]);
    expect(texts(document)).toEqual([lines.join(' ')]);
    expect(document.blocks[0]).toMatchObject({ type: 'paragraph', origin: 'ocr', confidence: 91 });
    expect(document.blocks[0]!.sources).toHaveLength(runs.length);
    expect(document.coverage[0]!.warnings).toEqual([]);
  });

  test('a large silent area between recognized lines stays visible', () => {
    const runs = [...words(lines[0]!, 60, 60), ...words(lines[1]!, 60, 450)];
    const document = expectComplete([page(runs, { graphics: scan })]);
    expect(texts(document)).toEqual([lines.join(' '), '[unknown] ', '[unknown] ']);
    expect(document.blocks[1]!.sources[0]!.bbox[1]).toBeLessThan(0.15);
    expect(document.blocks[1]!.sources[0]!.bbox[3]).toBeGreaterThan(0.7);
    expect(document.blocks[2]!.sources[0]!.bbox[3]).toBeGreaterThan(0.99);
  });

  test('drawings found in the pixels are shown and blank margins are not', () => {
    const runs = [...words(lines[0]!, 60, 260), ...words(lines[1]!, 60, 274)];
    const unreadInk = [box(80, 60, 200, 160), box(100, 420, 300, 560)];
    const document = expectComplete([page(runs, { graphics: scan, unreadInk })]);
    expect(texts(document)).toEqual(['[figure] ', lines.join(' '), '[figure] ']);
    expect(document.coverage[0]!.omittedGraphics).toEqual([{ bbox: [0, 0, 1, 1], reason: 'text-background' }]);
  });

  test('page numbers that OCR missed do not become a picture on every page', () => {
    const pages = [0, 1, 2].map((pageIndex) => page(
      lines.flatMap((line, index) => words(line, 60, 100 + index * 14)),
      { pageIndex, graphics: scan, unreadInk: [box(190, 565, 205, 575)] },
    ));
    const document = expectComplete(pages);
    expect(document.blocks.some(({ type }) => type === 'region')).toBe(false);
    expect(document.coverage[0]!.omittedGraphics).toHaveLength(2);
  });

  test('a small spot that no word explains stays in its line', () => {
    const above = [...lines, ...lines];
    const runs = above.flatMap((line, index) => words(line, 60, 100 + index * 14));
    const document = expectComplete([page([...runs, ...words('The lamp is lit', 80, 190)], { graphics: scan, unreadInk: [box(62, 182, 72, 192)] })]);
    expect(texts(document)).toEqual([above.join(' '), 'The lamp is lit']);
    expect(inline(document)).toEqual([['mark', 0]]);
  });

  test('unreliable words on a photograph stay in the picture', () => {
    const document = expectComplete([page(words('xq rn vv', 60, 100, { confidence: 21 }), { graphics: scan })]);
    expect(texts(document)).toEqual(['[page] xq rn vv']);
    expect(document.coverage[0]!.warnings).toEqual(['low-confidence-ocr']);
  });
});

describe('pictures', () => {
  const photo: GraphicRegion = { kind: 'image', bbox: box(40, 80, 300, 200) };

  test('a picture under visible text is shown and its text stays readable', () => {
    const document = expectComplete([page(column(60, 120), { graphics: [photo] })]);
    expect(texts(document)).toEqual(['[figure] ', prose.join(' ')]);
  });

  test('a picture that fills most of the page under visible words is not taken for a scan', () => {
    const document = expectComplete([page(column(60, 120), { graphics: [{ kind: 'image', bbox: box(0, 40, 400, 560) }] })]);
    expect(texts(document)).toEqual(['[figure] ', prose.join(' ')]);
    expect(document.coverage[0]!.omittedGraphics).toBeUndefined();
  });

  test('a scan with an invisible text layer is a background', () => {
    const scan: GraphicRegion = { kind: 'image', bbox: [0, 0, 1, 1], hiddenText: true };
    const document = expectComplete([page(column(60, 120), { graphics: [scan], unreadInk: [] })]);
    expect(texts(document)).toEqual([prose.join(' ')]);
    expect(document.coverage[0]!.omittedGraphics).toEqual([{ bbox: [0, 0, 1, 1], reason: 'text-background' }]);
  });

  const items = ['The gas is off', 'The door is shut', 'The lamp is lit'].map((value, index) => run(value, 80, 120 + index * 20));
  const mark = (index: number, look: number): GraphicRegion => ({ kind: 'vector', bbox: box(62, 113 + index * 20, 69, 120 + index * 20), mark: look });

  test('equal marks at line starts are bullets', () => {
    const document = expectComplete([page(items, { graphics: [0, 1, 2].map((index) => mark(index, 0)) })]);
    expect(document.blocks.map(({ type }) => type)).toEqual(['listItem', 'listItem', 'listItem']);
    expect(document.coverage[0]!.omittedGraphics!.map(({ reason }) => reason)).toEqual(['bullet', 'bullet', 'bullet']);
  });

  test('marks that differ stay visible in front of their items', () => {
    const document = expectComplete([page(items, { graphics: [mark(0, 0), mark(1, 1), mark(2, 0)] })]);
    expect(document.blocks.map(({ type }) => type)).toEqual(['listItem', 'listItem', 'listItem']);
    expect(inline(document)).toEqual([['mark', 0], ['mark', 0], ['mark', 0]]);
    expect(document.coverage[0]!.omittedGraphics).toBeUndefined();
  });

  test('a single box in front of an item is larger than a bullet and stays visible', () => {
    const tall: GraphicRegion = { kind: 'vector', bbox: box(62, 112, 70, 120), mark: 0 };
    const dot: GraphicRegion = { kind: 'vector', bbox: box(62, 114, 66, 118), mark: 0 };
    const [first] = items;
    expect(inline(expectComplete([page([first!], { graphics: [tall] })]))).toEqual([['mark', 0]]);
    const bullet = expectComplete([page([first!], { graphics: [dot] })]);
    expect(inline(bullet)).toEqual([]);
    expect(bullet.coverage[0]!.omittedGraphics).toMatchObject([{ reason: 'bullet' }]);
  });

  test('answers on one line keep their own box', () => {
    const document = expectComplete([page([
      run('Do you smoke?', 60, 100), run('Yes', 200, 100), run('No', 260, 100),
      run('Do you take any medicine?', 60, 120), run('Yes', 200, 120), run('No', 260, 120),
      run('Have you had an operation?', 60, 140), run('Yes', 200, 140), run('No', 260, 140),
    ], { graphics: [0, 1, 2].flatMap((row) => [188, 248].map((x): GraphicRegion =>
      ({ kind: 'vector', bbox: box(x, 92 + row * 20, x + 9, 101 + row * 20), mark: (row + x) % 3 }))) })]);
    expect(texts(document)).toEqual(['Do you smoke? Yes No', 'Do you take any medicine? Yes No', 'Have you had an operation? Yes No']);
    expect(document.blocks.map((block) => block.type !== 'region' && block.inlineRegions!.map(({ at }) => block.text.slice(at))))
      .toEqual([['Yes No', 'No'], ['Yes No', 'No'], ['Yes No', 'No']]);
  });

  test('boxes that show their answer only by their column stay one picture', () => {
    const document = expectComplete([page([
      run('Yes', 200, 100), run('No', 260, 100), run('Do you smoke?', 60, 120), run('Do you take any medicine?', 60, 140),
    ], { graphics: [203, 263].map((x) => ({ kind: 'vector', bbox: box(x, 112, x + 9, 142) })) })]);
    expect(texts(document)).toEqual(['[table] Yes\tNo\nDo you smoke?\nDo you take any medicine?']);
  });

  test('small pictures in the margin of running text do not turn it into a picture', () => {
    const lines = [...prose, 'and the lamps on the pier were lit all night, for', 'the clerk had not come back to put them out again', 'before the morning, when the gate was opened.'];
    const graphics = [102, 141].map((y): GraphicRegion => ({ kind: 'vector', bbox: box(230, y, 250, y + 19) }));
    const document = expectComplete([page(column(60, 110, lines), { graphics })]);
    expect(texts(document).join(' ')).toContain(lines.join(' '));
    expect(document.blocks.some((block) => block.type === 'region' && block.kind === 'table')).toBe(false);
  });

  test('more pictures between words than the text can hold are reported', () => {
    const rows = Array.from({ length: 70 }, (_, index) => [run('Press the key', 60, 20 + index * 8, { size: 6 }), run('to go on.', 110, 20 + index * 8, { size: 6 })]);
    const graphics = rows.map((_, index): GraphicRegion => ({ kind: 'vector', bbox: box(101, 16 + index * 8, 107, 20 + index * 8), mark: index }));
    const { warnings, omittedGraphics } = expectComplete([page(rows.flat(), { graphics })]).coverage[0]!;
    expect(warnings).toEqual(['graphics-omitted']);
    expect(omittedGraphics).toHaveLength(70);
  });
});

describe('meaning in small marks', () => {
  test('raised, lowered and struck text become styles', () => {
    const document = expectComplete([page([
      run('The lamp holds 10', 60, 100), run('4', 145, 95, { size: 7, runWidth: 4 }), run(' grains of H', 149, 100, { runWidth: 60 }),
      run('2', 209, 102, { size: 7, runWidth: 4 }), run('O and', 213, 100), run('may', 241, 100, { struck: true }), run('must stay.', 260, 100),
    ])]);
    const [block] = document.blocks;
    if (block?.type !== 'paragraph') throw new Error('Expected a paragraph.');
    expect(block.text).toBe('The lamp holds 104 grains of H2O and may must stay.');
    expect(block.styles!.map(({ kind, start, end }) => [kind, block.text.slice(start, end)]))
      .toEqual([['superscript', '4'], ['subscript', '2'], ['strike', 'may']]);
  });

  test('a fraction in a sentence stays a picture in its place', () => {
    const document = expectComplete([page([
      run('Add', 60, 100), run('3', 79, 95, { size: 7, runWidth: 4 }), run('4', 79, 104, { size: 7, runWidth: 4 }), run('cup of oil to the pan.', 88, 100),
    ], { graphics: [{ kind: 'vector', bbox: box(78, 96.6, 84, 97.2) }] })]);
    expect(texts(document)).toEqual(['Add cup of oil to the pan.']);
    expect(document.blocks[0]).toMatchObject({ inlineRegions: [{ kind: 'fraction', at: 4, pageIndex: 0, extractedText: '3/4' }] });
    expect(document.coverage[0]).toMatchObject({ totalRuns: 4, inBlocks: 2, inRegions: 2 });
  });

  test('a picture inside one run of text stands at the space it was drawn over', () => {
    const document = expectComplete([page([run('Press the    key', 60, 100)], { graphics: [{ kind: 'vector', bbox: box(107, 92, 116, 101), mark: 0 }] })]);
    const [block] = document.blocks;
    expect(block!.type !== 'region' && block!.text.slice(block!.inlineRegions![0]!.at)).toBe('key');
  });

  test('a mark inside the last word of a column does not tie it to the next column', () => {
    const document = expectComplete([page([...column(60, 100), ...column(214, 100)], { graphics: [{ kind: 'vector', bbox: box(203, 107.5, 209, 113.5), mark: 0 }] })]);
    expect(texts(document)).toEqual([prose.join(' '), prose.join(' ')]);
  });

  test('a line of nothing but symbols around a fraction is one formula', () => {
    const document = expectComplete([page([
      ...column(60, 100), run('x =', 100, 160, { runWidth: 15 }), run('a', 121, 155, { size: 7, runWidth: 4 }), run('b', 121, 164, { size: 7, runWidth: 4 }), ...column(60, 200),
    ], { graphics: [{ kind: 'vector', bbox: box(120, 156.6, 126, 157.2) }] })]);
    expect(document.blocks.map((block) => block.type === 'region' ? block.kind : block.type)).toEqual(['paragraph', 'equation', 'paragraph']);
  });

  test('the bar of a root keeps the root and what stands under it together', () => {
    const document = expectComplete([page([run('The side is', 60, 100), run('√', 118, 100, { runWidth: 6 }), run('72', 125, 100, { runWidth: 10 }), run('steps long.', 142, 100)], {
      graphics: [{ kind: 'vector', bbox: box(124, 91, 136, 91.6) }],
    })]);
    expect(texts(document)).toEqual(['The side is steps long.']);
    expect(document.blocks[0]).toMatchObject({ inlineRegions: [{ kind: 'fraction', extractedText: '√72' }] });
  });

  test('a picture after the last word of a line stays there', () => {
    const document = expectComplete([page([run('Press the key', 60, 100)], { graphics: [{ kind: 'vector', bbox: box(132, 92, 141, 101), mark: 0 }] })]);
    expect(inline(document)).toEqual([['mark', 'Press the key'.length]]);
  });
});

describe('reading order of short cells', () => {
  test('terms are followed by their definitions', () => {
    const terms = ['Adit', 'Bilge', 'Coping', 'Dormer'];
    const meanings = ['A level passage into a mine,', 'cut from the side of the hill.'];
    const runs = [...terms.map((term, index) => run(term, 60, 100 + index * 32)),
      ...terms.flatMap((_, index) => meanings.map((line, at) => run(line, 160, 100 + index * 32 + at * 13)))];
    expect(texts(expectComplete([page(runs)]))).toEqual(terms.flatMap((term) => [term, meanings.join(' ')]));
  });
});

test('Hebrew terms on the right are followed by their definitions on the left', () => {
  const terms = ['עוגן', 'חבל', 'מפרש', 'משוט'];
  const meanings = ['כלי כבד ששומר על הספינה', 'שלא תיסחף עם הזרם'];
  const runs = terms.flatMap((term, index) => [
    run(term, 330, 100 + index * 32), ...meanings.map((line, at) => run(line, 180, 100 + index * 32 + at * 13, { runWidth: 110 - at * 20 })),
  ]);
  expect(texts(expectComplete([page(runs)]))).toEqual(terms.flatMap((term) => [term, meanings.join(' ')]));
});

describe('entries, losses and drawings on frames', () => {
  const loss = (document: ReflowDocument) => document.blocks.map((block) => block.type === 'region' ? [block.loss, block.extractedText] : block.text);

  test('a form entry follows the line it was entered in', () => {
    const document = expectComplete([page([run('Your name:', 60, 100), run('Your address:', 60, 130)], {
      entries: [{ bbox: box(150, 92, 300, 104), text: 'Harald Vik' }, { bbox: box(150, 122, 300, 134), text: 'Quay 4' }],
      warnings: ['annotations-not-in-text'],
    })]);
    expect(loss(document)).toEqual(['Your name:', ['annotation', 'Harald Vik'], 'Your address:', ['annotation', 'Quay 4']]);
  });

  test('an entry far to the right belongs to the label on its line, and its drawn field is not shown again', () => {
    const document = expectComplete([page([run('Write your name in capital letters on this line:', 60, 100), run('Name:', 60, 120)], {
      graphics: [{ kind: 'vector', bbox: box(298, 110, 382, 126) }], entries: [{ bbox: box(300, 112, 380, 124), text: 'VIK' }],
    })]);
    expect(loss(document).at(-1)).toEqual(['annotation', 'VIK']);
    expect(loss(document).filter((entry) => typeof entry !== 'string')).toHaveLength(1);
    const between = expectComplete([page([run('Write your name in capital letters on this line:', 60, 100), run('Name:', 60, 120), run('Then sign below.', 60, 140)], {
      entries: [{ bbox: box(300, 112, 380, 124), text: 'VIK' }],
    })]);
    expect(loss(between)).toEqual(['Write your name in capital letters on this line: Name:', ['annotation', 'VIK'], 'Then sign below.']);
  });

  test('a stamp under the text comes after it, and one inside a picture is shown with the picture', () => {
    const photo: GraphicRegion = { kind: 'image', bbox: box(60, 300, 200, 400) };
    const document = expectComplete([page(column(60, 100), {
      graphics: [photo], entries: [{ bbox: box(200, 200, 280, 230) }, { bbox: box(100, 320, 140, 340), text: 'Seen' }],
    })]);
    expect(loss(document)).toEqual([prose.join(' '), ['annotation', ''], [undefined, '']]);
  });

  test('a tick box of a form stands in its line and says whether it is ticked', () => {
    const document = expectComplete([page([run('I want the newsletter', 80, 100)], {
      graphics: [{ kind: 'vector', bbox: box(62, 92, 71, 101), mark: 0 }], entries: [{ bbox: box(62, 92, 71, 101), text: '☑', tickBox: true }],
    })]);
    expect(document.blocks).toHaveLength(1);
    expect(document.blocks[0]).toMatchObject({ type: 'listItem', inlineRegions: [{ kind: 'mark', at: 0, extractedText: '☑' }] });
  });

  test('a picture that could not be decoded is marked where it stands', () => {
    const missing: GraphicRegion = { kind: 'image', bbox: box(60, 150, 250, 250), missing: true };
    const document = expectComplete([page([...column(60, 100), ...column(60, 300)], { graphics: [missing] })]);
    expect(loss(document)).toEqual([prose.join(' '), ['picture', ''], prose.join(' ')]);
  });

  test('a lost picture is still marked when other drawing touches it', () => {
    const missing: GraphicRegion = { kind: 'image', bbox: box(60, 150, 250, 250), missing: true };
    const drawing: GraphicRegion = { kind: 'vector', bbox: box(100, 180, 240, 290) };
    expect(loss(expectComplete([page(column(60, 100), { graphics: [missing, drawing] })]))).toContainEqual(['picture', '']);
  });

  test('the rest of a damaged page is marked after its text', () => {
    const document = expectComplete([page(column(60, 100), { warnings: ['page-damaged'] }), page(column(60, 100), { pageIndex: 1 })]);
    expect(loss(document)).toEqual([prose.join(' '), ['content', ''], prose.join(' ')]);
  });

  test('a chart on a tinted box is shown, and the text beside it stays text', () => {
    const chart = box(80, 180, 200, 260);
    const tint: GraphicRegion = { kind: 'vector', bbox: box(50, 80, 260, 280), parts: [chart] };
    const document = expectComplete([page(column(60, 100), { graphics: [tint] })]);
    expect(texts(document)).toEqual([prose.join(' '), '[figure] ']);
    expect(document.coverage[0]!.omittedGraphics).toMatchObject([{ reason: 'decoration' }]);
    const colouredPage = expectComplete([page(column(60, 100), { graphics: [{ kind: 'vector', bbox: [0, 0, 1, 1], parts: [chart] }] })]);
    expect(texts(colouredPage)).toEqual([prose.join(' '), '[figure] ']);
  });
});

describe('titles and page numbers', () => {
  const withTitle = (title: (index: number) => string, body: (index: number) => TextRun[], options: { size?: number } = {}) =>
    [0, 1, 2, 3].map((pageIndex) => page([run(title(pageIndex), 60, 50, { size: 7, ...options }), ...body(pageIndex)], { pageIndex }));
  const whole = () => column(60, 100);
  const flowing = (index: number) => column(60, 100, index === 0 ? prose.slice(0, 2) : ['passengers it carried across the wide grey river to', ...prose.slice(0, 2)]);

  test.each([
    ['numbered questions', (index: number) => `Question ${index + 1}`],
    ['roman numerals', (index: number) => ['I', 'II', 'III', 'IV'][index]!],
    ['years', (index: number) => String(1914 + index)],
    ['a repeated title', () => 'Exercises'],
  ])('%s above texts of their own stay', (_, title) => {
    const document = expectComplete(withTitle(title, whole));
    expect(document.coverage.flatMap(({ excluded }) => excluded)).toEqual([]);
  });

  test('numbers above running text are page numbers', () => {
    const document = expectComplete(withTitle((index) => String(index + 11), flowing));
    expect(document.coverage.map(({ excluded }) => excluded.map(({ reason }) => reason))).toEqual(Array(4).fill(['page-number']));
  });

  test('numbers that do not follow the pages stay', () => {
    const document = expectComplete(withTitle((index) => String([12, 40, 7, 19][index]), flowing));
    expect(document.coverage.flatMap(({ excluded }) => excluded)).toEqual([]);
  });

  test('Roman numbers and lesson titles above verses or lessons stay, small or not', () => {
    const verse = () => ['The granite keeps the mark of snow', 'And no one asks the ferry home'].map((line, index) => run(line, 60, 100 + index * 14));
    for (const [title, size] of [[['XII', 'XIII', 'XIV', 'XV'], 10], [['LESSON 1', 'LESSON 2', 'LESSON 3', 'LESSON 4'], 8]] as const) {
      const document = expectComplete(title.map((text, pageIndex) => page([run(text, 60, 40, { size }), ...verse()], { pageIndex })));
      expect(document.coverage.flatMap(({ excluded }) => excluded)).toEqual([]);
    }
  });

  test('a page number with the number of pages is quoted as left out', () => {
    const document = expectComplete([0, 1, 2].map((pageIndex) => page([...column(60, 100), run(`Page ${pageIndex + 1} of 3`, 180, 580, { size: 7 })], { pageIndex })));
    expect(document.coverage.map(({ excluded }) => excluded.map(({ reason, text: quoted }) => [reason, quoted])))
      .toEqual([1, 2, 3].map((number) => [['page-number', `Page ${number} of 3`]]));
  });

  test.each([
    ['a counted title in the type of the text', (index: number) => `Question ${index + 4}`, 7],
    ['a large title', () => 'Contents', 14],
    ['a count that does not rise', () => 'Page 2 of 5', 7],
  ])('%s above running text stays', (_, title, size) => {
    const document = expectComplete(withTitle(title, flowing, { size }));
    expect(document.coverage.flatMap(({ excluded }) => excluded)).toEqual([]);
  });

  test('a page that holds only the header keeps it', () => {
    const pages = [0, 1, 2, 3].map((pageIndex) => page([run('The Long Ferry', 150, 40, { size: 6 }), ...pageIndex === 3 ? [] : flowing(pageIndex)], { pageIndex }));
    const { blocks, coverage } = expectComplete(pages);
    expect(coverage.map(({ excluded }) => excluded.length)).toEqual([1, 1, 1, 0]);
    expect(blocks.at(-1)).toMatchObject({ text: 'The Long Ferry' });
  });

  test('a page never loses its only line, and such lines are not joined', () => {
    const document = expectComplete(withTitle(() => 'the same words', () => []));
    expect(texts(document)).toEqual(Array(4).fill('the same words'));
  });
});

describe('kinds of text', () => {
  const type = (value: string, y: number, more: Partial<TextRun> = {}) => run(value, 60, y, { size: 7, runWidth: value.length * 3.4, ...more });

  test('an initial does not start a list, and lettered points do', () => {
    expect(expectComplete([page([type('M. Rossi came to the harbour.', 100), ...column(60, 130)])]).blocks[0]!.type).toBe('paragraph');
    const points = [type('A. The first point.', 100), type('B. The second point.', 113), ...column(60, 140)];
    expect(expectComplete([page(points)]).blocks.map((block) => block.type)).toEqual(['listItem', 'listItem', 'paragraph']);
  });

  test('neighbouring initials in names are no list', () => {
    const names = ['J. Harlow', 'K. Vik', 'S. Berg wrote the first part.'].map((name, index) => type(name, 100 + index * 20));
    expect(expectComplete([page(names)]).blocks.map((block) => block.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
  });

  test('a word search keeps its rows as a picture', () => {
    const rows = ['t i x l z w', 'o y h u b f', 'h m r d s a', 'n g e r p q'].map((letters, index) => run(letters, 60, 100 + index * 14));
    expect(expectComplete([page(rows)]).blocks).toMatchObject([{ type: 'region', kind: 'table' }]);
  });

  test('a code sample keeps its lines as a picture', () => {
    const code = ['def f(x):', '    if x > 3:', '        return x * 2'].map((line, index) =>
      run(line.trim(), 60 + (line.length - line.trimStart().length) * 3, 160 + index * 10, { size: 7, monospaced: true }));
    const document = expectComplete([page([...column(60, 100), ...code, ...column(60, 210)])]);
    expect(texts(document)[1]).toBe('[unknown] def f(x):\nif x > 3:\nreturn x * 2');
  });

  test('Chinese lines join without a space', () => {
    const document = expectComplete([page([run('这是一个很长的中文段落', 60, 100, { runWidth: 110 }), run('用来测试换行', 60, 114, { runWidth: 60 })])]);
    expect(texts(document)).toEqual(['这是一个很长的中文段落用来测试换行']);
  });

  test('Arabic letter shapes become letters', () => {
    expect(normalizeText('\uFEDF\uFED0\uFE94')).toBe('لغة');
  });

  test('Arabic fonts that name letters of Urdu or Persian are corrected, and Persian is not', () => {
    const spell = (value: string) => texts(expectComplete([page([run(value, 60, 100)])]))[0];
    expect(spell('\uFBADر القد\uFBFFم')).toBe('هر القديم');
    expect(spell('گفت که \u06CCک')).toBe('گفت که \u06CCک');
  });

  test('brackets in right-to-left text open before their words, whichever shape the file names', () => {
    for (const [first, last] of [[')', '('], ['(', ')']] as const) {
      const document = expectComplete([page([
        run('שלום', 200, 100, { runWidth: 20 }), run(first, 192, 100, { runWidth: 4 }), run('עולם', 171, 100, { runWidth: 21 }), run(last, 167, 100, { runWidth: 4 }),
      ])]);
      expect(texts(document)).toEqual(['שלום (עולם)']);
    }
  });

  test('Korean lines that may break inside a word are reported', () => {
    const lines = (second: string) => [run('봄이 되자 시에서 수리를 시작했고 마침내 열', 60, 100, { runWidth: 200 }), run(second, 60, 114, { runWidth: 80 })];
    const unsure = expectComplete([page(lines('렸다. 그리고'))]);
    expect(unsure.coverage[0]!.warnings).toEqual(['possible-garbled-text']);
    const known = expectComplete([page([...lines('렸다. 그리고'), run('문이 열렸다.', 60, 200)])]);
    expect(texts(known)[0]).toContain('마침내 열렸다.');
  });

  test('unnamed characters and fragile scripts are reported', () => {
    for (const value of ['The sum is \u0000 today', 'नमस्ते दुनिया']) {
      expect(expectComplete([page([run(value, 60, 100)])]).coverage[0]!.warnings).toEqual(['possible-garbled-text']);
    }
  });

  test('a single sideways word follows the rotation of its page', () => {
    const sideways: TextRun = { text: 'Plates', origin: 'digital', fontSize: 10 / height, bbox: box(100, 200, 110, 230) };
    const document = expectComplete([page([sideways], { rotation: 90 })]);
    expect(texts(document)).toEqual(['Plates']);
    expect(document.coverage[0]!.warnings).toEqual([]);
  });
});

test('a damaged page without content is shown as it is', () => {
  const document = expectComplete([page([], { warnings: ['page-damaged'] }), page([], { pageIndex: 1 })]);
  expect(texts(document)).toEqual(['[page] ']);
});

test('arbitrary placements never lose a run', () => {
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const vocabulary = ['a', '12', 'the', '=', 'harbour', '•', 'Figure 1.', 'x', 'very long remark about boats', '-', 'שלום', 'end.'];
  for (let round = 0; round < 25; round += 1) {
    const pages = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, pageIndex) => page(
      Array.from({ length: Math.floor(random() * 60) }, () => run(
        vocabulary[Math.floor(random() * vocabulary.length)]!, random() * 350, 10 + Math.floor(random() * 45) * 13,
        { size: 6 + Math.floor(random() * 4) * 4, origin: random() < 0.3 ? 'ocr' : 'digital', bold: random() < 0.2 },
      )),
      {
        pageIndex,
        graphics: Array.from({ length: Math.floor(random() * 5) }, () => {
          const [x, y] = [random() * 300, random() * 500];
          return { kind: random() < 0.5 ? 'image' : 'vector', bbox: box(x, y, x + random() * 100, y + random() * 100) } as const;
        }),
      },
    ));
    expect(reconstruct(pages)).toEqual(expectComplete(pages));
  }
}, 30_000);

describe('text rules', () => {
  test('ligatures, spaces and invisible characters', () => {
    expect(normalizeText('of\uFB01ce\u00A0\u2003 \uFB02oor co\u00ADoperate\u200B')).toBe('office floor cooperate');
  });

  test('single letters say nothing about a missing character map', () => {
    expect(looksGarbled('q w z x k j v b f g h m p u y c d l '.repeat(30))).toBe(false);
  });

  test('garbled text is told apart from prose', () => {
    expect(looksGarbled(prose.join(' '))).toBe(false);
    expect(looksGarbled('\uFFFD\uFFFD\uFFFD\uFFFD')).toBe(true);
    const shifted = prose.join(' ').replace(/[a-z]/g, (letter) => String.fromCharCode((letter.charCodeAt(0) - 97 + 1) % 26 + 97));
    expect(looksGarbled(shifted.repeat(2))).toBe(true);
  });

  test('uncommon compounds survive when the document offers no evidence', () => {
    const vocabulary = buildVocabulary(['The boat was on the water and they walked home.']);
    const compounds = ('blue-green sea-green vice-president court-martial brass-bound lime-washed mother-tongue x-ray by-product ' +
      'on-site part-time full-length decision-making user-friendly cost-effective sugar-free merry-making clear-cut absent-minded ' +
      'cold-blooded sun-dried moss-covered lamp-lit stone-faced quick-witted co-operate re-enter pre-war anti-hero ice-cold jet-black ' +
      'time-honoured tight-lipped second-hand passer-by broad-shouldered copper-bottomed knife-edge fire-resistant mother-in-law ' +
      'sea-bound gas-lit wine-dark salt-stained storm-tossed ivy-clad candle-maker rose-tinted snow-capped fur-lined air-raid ' +
      'book-keeper hot-tempered weather-beaten hard-won egg-shaped slate-roofed wind-blown horse-drawn far-fetched bone-dry ' +
      'skin-deep pitch-black iron-clad oil-soaked ten-ton two-ply bird-like fever-ridden dew-soaked ash-grey').split(' ');
    const destroyed = compounds.filter((word) => {
      const at = word.indexOf('-') + 1;
      return joinsWithoutHyphen(word.slice(0, at), word.slice(at), vocabulary);
    });
    expect(destroyed).toEqual([]);
  });

  test('evidence in the document decides both ways', () => {
    const vocabulary = buildVocabulary(['the lighthouse and the rose-garden']);
    expect(joinsWithoutHyphen('light-', 'house', vocabulary)).toBe(true);
    expect(joinsWithoutHyphen('rose-', 'garden', vocabulary)).toBe(false);
    expect(joinsWithoutHyphen('Anglo-', 'Saxon', vocabulary)).toBe(false);
    expect(joinsWithoutHyphen('light\u00AD', 'ning', vocabulary)).toBe(true);
  });
});
