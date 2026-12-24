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

  test('side-by-side text that is neither columns nor a table falls back with a warning', () => {
    const rows = [0, 1, 2, 3, 4, 5].flatMap((row) => [
      run(`Left ${row}`, 40 + row * 23, 100 + row * 14, { runWidth: 60 }),
      run('a loose remark', 230 - row * 9, 100 + row * 14, { runWidth: 90 }),
    ]);
    const document = expectComplete([page([...rows, ...column(60, 300)])]);
    expect(document.blocks.map((block) => block.type === 'region' && block.kind)).toEqual(['page']);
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
      run('The Long Ferry', 150, 40, { size: 8 }), ...column(60, 100), run(number, 195, 570, { size: 8 }),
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
    const document = expectComplete([page(runs, { graphics: scan, warnings: ['ocr-required'] })]);
    expect(texts(document)).toEqual([lines.join(' ')]);
    expect(document.blocks[0]).toMatchObject({ type: 'paragraph', origin: 'ocr', confidence: 91 });
    expect(document.blocks[0]!.sources).toHaveLength(runs.length);
    expect(document.coverage[0]!.warnings).toEqual([]);
  });

  test('a large silent area between recognized lines stays visible', () => {
    const runs = [...words(lines[0]!, 60, 60), ...words(lines[1]!, 60, 450)];
    const document = expectComplete([page(runs, { graphics: scan })]);
    expect(texts(document)).toEqual([lines.join(' '), '[unknown] ']);
    expect(document.blocks[1]!.sources[0]!.bbox[1]).toBeLessThan(0.15);
    expect(document.blocks[1]!.sources[0]!.bbox[3]).toBeGreaterThan(0.7);
  });

  test('unreliable words on a photograph stay in the picture', () => {
    const document = expectComplete([page(words('xq rn vv', 60, 100, { confidence: 21 }), { graphics: scan })]);
    expect(texts(document)).toEqual(['[page] xq rn vv']);
    expect(document.coverage[0]!.warnings).toEqual(['low-confidence-ocr']);
  });
});

test('arbitrary placements never lose a run', () => {
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const vocabulary = ['a', '12', 'the', '=', 'harbour', '•', 'Figure 1.', 'x', 'very long remark about boats', '-', 'שלום', 'end.'];
  for (let round = 0; round < 100; round += 1) {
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
});

describe('text rules', () => {
  test('ligatures, spaces and invisible characters', () => {
    expect(normalizeText('of\uFB01ce\u00A0\u2003 \uFB02oor co\u00ADoperate\u200B')).toBe('office floor cooperate');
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
