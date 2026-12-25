// Passages that have to stay whole: tables, formulas, code, lists of definitions and text beside drawings.
import { describe, expect, test } from 'vitest';
import type { GraphicRegion, SourcePage, TextRun } from './model.ts';
import { reconstruct } from './reconstruct.ts';
import { box, column, expectComplete, page, prose, run, texts, words } from './test-pages.ts';

const rule = (x0: number, y: number, x1: number): GraphicRegion => ({ kind: 'vector', bbox: box(x0, y, x1, y + 0.6) });
const warningsOf = (own: SourcePage) => reconstruct([own]).coverage[0]!.warnings;
const lines = (own: readonly string[], x: number, y: number, options: Partial<TextRun> & { runWidth?: number } = {}) =>
  own.map((line, index) => run(line, x, y + index * 13, options));

describe('one page never stops the book', () => {
  test('a table between rules of slightly different width is counted once', () => {
    const cells = ['Tooth', 'Width', 'Length', 'Depth'].flatMap((name, row) => [
      run(name, 66, 112 + row * 20), run(String(11 + row), 180, 112 + row * 20), run(String(24 + row), 280, 112 + row * 20)]);
    const document = expectComplete([page([...cells, ...column(60, 300)], {
      graphics: [rule(60, 100, 340), rule(64, 118, 344), rule(60, 158, 340), rule(64, 178, 344)],
    })]);
    expect(texts(document).filter((text) => text.includes('Width'))).toHaveLength(1);
  });

  test('a page that cannot be read is shown as a picture with a warning', () => {
    const good = page(column(60, 100));
    const bad = page([run('Lost', 60, 100)], { pageIndex: 1 });
    // Stands for any mistake in the rules, which nobody can foresee.
    Object.defineProperty(bad.runs[0]!, 'fontSize', { get() { throw new Error('Unexpected'); }, enumerable: false });
    const document = reconstruct([good, bad, { ...good, pageIndex: 2 }]);
    expect(texts(document)).toEqual([prose.join(' '), '[page] Lost', prose.join(' ')]);
    expect(document.coverage.map(({ warnings }) => warnings)).toEqual([[], ['prose-in-picture'], []]);
    expect(document.coverage[1]).toMatchObject({ totalRuns: 1, inRegions: 1 });
  });
});

test('text that does not show on the page is counted and never read', () => {
  const { blocks, coverage } = reconstruct([page(column(60, 100), { unseen: [run('figure.eps', 60, 300)] })]);
  expect(blocks).toHaveLength(1);
  expect(coverage[0]).toMatchObject({ totalRuns: 4, inBlocks: 3, excluded: [{ text: 'figure.eps', reason: 'not-visible' }] });
});

test('a character without a certain name is shown as it is printed', () => {
  const document = expectComplete([page([run('at most', 60, 100), run('6', 100, 100, { runWidth: 6, unsure: true }), run('steps away', 110, 100)])]);
  expect(texts(document)).toEqual(['at most steps away']);
  expect(document.blocks[0]).toMatchObject({ inlineRegions: [{ kind: 'icon', at: 8 }] });
});

describe('code', () => {
  const typed = { fontName: 'Courier', monospaced: true } as const;
  const sample = ['def area(radius):', '    a = math.pi * radius**2', '    return a'];

  test('keeps its lines in a book of prose', () => {
    const document = expectComplete([page([...column(60, 100), ...lines(sample, 60, 160, typed), ...column(60, 230)])]);
    expect(texts(document)[1]).toBe(`[unknown] ${sample.map((line) => line.trim()).join('\n')}`);
    expect(document.coverage[0]!.warnings).toEqual([]);
  });

  test('also on a page that shows nothing else', () => {
    const pages = [page(column(60, 100)), page([...column(60, 100), ...column(60, 200), ...column(60, 300), ...column(60, 400)], { pageIndex: 1 }), page(lines(sample, 60, 100, typed), { pageIndex: 2 })];
    expect(reconstruct(pages).blocks.at(-1)).toMatchObject({ type: 'region', extractedText: sample.map((line) => line.trim()).join('\n') });
  });

  test('a book from a typewriter is prose', () => {
    const letter = ['We left before the snow came and', 'nobody at the station knew where', 'the last train had gone that day.'];
    expect(texts(expectComplete([page(lines(letter, 60, 100, typed))]))).toEqual([letter.join(' ')]);
  });
});

describe('formulas', () => {
  test('a displayed formula stays at its place in the sentence', () => {
    const [before, after] = [['Using the second law of motion and the', 'weight that was measured on the scale,'], ['where the units are those of the table', 'at the end of this book.']];
    const document = expectComplete([page([...lines(before, 60, 100, { runWidth: 190 }), run('F = m a + b', 120, 146), ...lines(after, 60, 176, { runWidth: 190 })])]);
    expect(texts(document)).toEqual([before.join(' '), '[equation] F = m a + b', after.join(' ')]);
  });

  test('the steps of a calculation with fractions are one picture', () => {
    const step = (y: number, above: string, below: string): [TextRun[], GraphicRegion] =>
      [[run('=', 120, y), run(above, 134, y - 7, { runWidth: 20 }), run(below, 134, y + 8, { runWidth: 20 })], rule(133, y - 3, 156)];
    const [first, second] = [step(150, 'F', 'm'), step(180, '5 N', '2 kg')];
    const document = expectComplete([page([...column(60, 80), run('a', 110, 150), ...first[0], ...second[0], ...column(60, 230)], { graphics: [first[1], second[1]] })]);
    expect(document.blocks.map(({ type }) => type)).toEqual(['paragraph', 'region', 'paragraph']);
    expect(texts(document)[1]).toContain('[equation]');
  });

  test('tall brackets are not lost from their formula', () => {
    const document = expectComplete([page([...column(60, 80), run('( )', 130, 150, { runWidth: 80 }), run('k = n − h d + b − c', 90, 158, { runWidth: 140 }), ...column(60, 200)])]);
    expect(texts(document).filter((text) => text.includes('k = n'))).toEqual([expect.stringContaining('[equation] ( )')]);
  });

  test('numbers at the margin do not put the order in doubt', () => {
    const numbered = [110, 140, 170].flatMap((y, index) => [run(`x = ${index} + y`, 100, y), run(`(${index + 1})`, 320, y)]);
    expect(warningsOf(page([...column(60, 50), ...numbered, ...column(60, 210), ...column(60, 270)]))).toEqual([]);
  });
});

describe('lists of definitions and algorithms', () => {
  const entries: [string, string[]][] = [
    ['term', ['current leader']], ['index', ['place of the entry that comes next', 'right before it']],
    ['entries', ['what is to be stored in there, or', 'nothing at all']], ['commit', ['last place that is known to be safe']],
  ];
  const list = (x: number, y: number) => {
    let at = y;
    return entries.flatMap(([term, meaning]) => {
      const own = [run(term, x, at, { size: 7 }), ...meaning.map((line, index) => run(line, x + 45, at + index * 9, { size: 7 }))];
      at += meaning.length * 9;
      return own;
    });
  };
  const joined = entries.map(([term, meaning]) => `${term} ${meaning.join(' ')}`);

  test('two framed lists side by side are read one after the other, each term with its meaning', () => {
    const [left, right] = [list(40, 100), list(220, 100)];
    const frame = (x0: number, x1: number): GraphicRegion => ({ kind: 'vector', bbox: box(x0, 85, x1, 260) });
    const texted = (own: readonly string[]) => own.join(' ').replace(/\s+/g, ' ');
    const notes = [column(40, 180), column(220, 180)];
    const document = expectComplete([page([...left, ...notes[0]!, ...right, ...notes[1]!], { graphics: [frame(35, 205), frame(215, 385)] })]);
    expect(texted(texts(document))).toBe(texted([...joined, ...prose, ...joined, ...prose]));
  });

  test('dots lead from a sign to its meaning', () => {
    const dotted = [['W . . . . . .', 'weight'], ['net force . .', 'another way of saying']] as const;
    const runs = dotted.flatMap(([term, meaning], index) => [run(term, 60, 100 + index * 13, { runWidth: 70 }), run(meaning, 145, 100 + index * 13)]);
    expect(texts(expectComplete([page(runs)]))).toEqual(dotted.map((entry) => entry.join(' ')));
  });

  test('algorithms side by side are two pictures', () => {
    const algorithm = (x: number, name: string) => ({
      runs: [run(name, x, 110, { size: 8 }), run('Input: x', x, 126, { size: 8 }), run('1: A ← x', x, 138, { size: 8 }), run('▹ remark', x + 90, 150, { size: 8 }), run('2: return A', x, 162, { size: 8 })],
      graphics: [rule(x, 100, x + 150), rule(x, 114, x + 150), rule(x, 168, x + 150)],
    });
    const [first, second] = [algorithm(40, 'Algorithm 1 Plain'), algorithm(210, 'Algorithm 2 Selective')];
    const document = expectComplete([page([...first.runs, ...second.runs, ...column(40, 220)], { graphics: [...first.graphics, ...second.graphics] })]);
    expect(texts(document)).toEqual([
      '[figure] Algorithm 1 Plain\nInput: x\n1: A ← x\n▹ remark\n2: return A',
      '[figure] Algorithm 2 Selective\nInput: x\n1: A ← x\n▹ remark\n2: return A', prose.join(' '),
    ]);
  });
});

describe('text beside drawings on a scan', () => {
  const scan = { kind: 'image', bbox: [0, 0, 1, 1] } as const;
  const passage = ['The silver shoes are yours and you', 'have them to wear. And she reached', 'down and picked up the shoes, and', 'after shaking the dust out of them'];
  const above = ['It was late in the evening when they met, and the', 'road was empty all the way down to the old bridge.'];
  const runs = (own: readonly string[], y: number) => own.flatMap((line, index) => words(line, 40, y + index * 13));

  test('a passage that loses words to a drawing is shown whole', () => {
    const all = [...runs(above, 60), ...runs(passage, 200)];
    const drawing = box(196, 150, 380, 320);
    const document = expectComplete([page(all, { graphics: [scan], unreadInk: [drawing] })]);
    expect(texts(document)).toEqual([above.join(' '), `[unknown] ${passage.join('\n')}`]);
    expect(document.coverage[0]!.warnings).toEqual(['prose-in-picture']);
  });

  test('a drawing that keeps its distance changes nothing', () => {
    const document = expectComplete([page([...runs(above, 60), ...runs(passage, 200)], { graphics: [scan], unreadInk: [box(260, 150, 380, 320)] })]);
    expect(document.blocks.filter(({ type }) => type === 'paragraph')).toHaveLength(2);
    expect(document.coverage[0]!.warnings).toEqual([]);
  });

  test('words full of signs that no word has are shown and not read', () => {
    const noisy = ['"w4i]S^n house did it, anyway," replied the little', 'old lookeil^nd woman, and that is the same thing.'];
    expect(texts(expectComplete([page([...runs(above, 60), ...runs(noisy, 120)], { graphics: [scan], unreadInk: [] })]))).toEqual([above.join(' '), `[unknown] ${noisy.join('\n')}`]);
  });

  test('a caption in small type beside a passage does not cost its text', () => {
    const caption = words('Method of forming joints', 224, 213, { size: 7 });
    const all = [...runs(above, 60), ...runs(passage, 200), ...caption];
    const document = expectComplete([page(all, { graphics: [scan], unreadInk: [box(220, 150, 380, 320)] })]);
    expect(texts(document)).toContain(passage.join(' '));
    expect(document.coverage[0]!.warnings).toEqual([]);
  });

  test('a line with one damaged word beside such a passage goes with it', () => {
    const noisy = ['"w4i]S^n house did it, anyway," replied the little', 'old lookeil^nd woman, and that is the same thing.'];
    const next = ['"There^s nothing to be done," said the woman.'];
    const own = [...runs(passage, 40), ...runs(noisy, 120), ...runs(next, 160), ...runs(passage, 200)];
    const shown = texts(expectComplete([page(own, { graphics: [scan], unreadInk: [] })]));
    expect(shown.filter((text) => text.startsWith('['))).toEqual([`[unknown] ${noisy.join('\n')}`, `[unknown] ${next[0]}`]);
    // One such word alone is a slip in text that can be read.
    expect(texts(expectComplete([page([...runs(above, 60), ...runs(next, 120)], { graphics: [scan], unreadInk: [] })]))).toEqual([[...above, ...next].join(' ')]);
  });

  test('a stroke of a pen on the first word does not move it into the line above', () => {
    const all = runs(passage, 200);
    const marked = all.find(({ text }) => text === 'down')!;
    marked.bbox = [marked.bbox[0], marked.bbox[1] - 11 / 600, marked.bbox[2], marked.bbox[3] + 2 / 600];
    expect(texts(expectComplete([page(all, { graphics: [scan], unreadInk: [] })]))).toEqual([passage.join(' ')]);
  });
});
