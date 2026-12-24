import { OPS } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import { describe, expect, test } from 'vitest';
import { extractSourcePage, maxTextRuns } from './extract-page.ts';

type Item = { str: string; x?: number; y?: number; width?: number; font?: string };
type Options = { items?: Item[]; operators?: [number, unknown[]][] | Error; fontDelay?: number; brokenText?: boolean; annotations?: object[] | Error; rotate?: number };

/** Only the parts of a PDF.js page that extraction reads. The crop box starts at (100, 50). */
function fakePage({ items = [], operators = [], fontDelay, brokenText, annotations = [], rotate = 0 }: Options) {
  const fonts = new Map<string, object>();
  const bold = { name: 'ABCDEF+Example-Bold', bold: true };
  if (fontDelay === undefined) fonts.set('f1', bold);
  return {
    pageNumber: 1,
    view: [100, 50, 500, 650],
    userUnit: 1,
    rotate,
    getAnnotations: () => annotations instanceof Error ? Promise.reject(annotations) : Promise.resolve(annotations),
    commonObjs: {
      has: (id: string) => fonts.has(id),
      get(id: string, callback?: () => void) {
        if (callback) setTimeout(() => { fonts.set(id, bold); callback(); }, fontDelay);
        return fonts.get(id);
      },
    },
    getOperatorList: () => operators instanceof Error
      ? Promise.reject(operators)
      : Promise.resolve({ fnArray: operators.map(([operation]) => operation), argsArray: operators.map(([, args]) => args) }),
    streamTextContent: () => new ReadableStream({
      start(controller) {
        if (brokenText) return controller.error(new Error('Broken content stream'));
        // PDF.js describes a font only in the first chunk that uses it.
        const seen = new Set<string>();
        for (const { str, x = 120, y = 600, width = 80, font = 'f1' } of items) {
          controller.enqueue({
            styles: seen.has(font) ? {} : { [font]: { ascent: 0.7, descent: -0.3 } },
            items: [{ str, transform: [10, 0, 0, 10, x, y], width, height: 10, fontName: font, hasEOL: false }],
          });
          seen.add(font);
        }
        controller.close();
      },
    }),
  } as unknown as PDFPageProxy;
}

const extract = (options: Options) => extractSourcePage(fakePage(options), new AbortController().signal);
const rectangle = (x0: number, y0: number, x1: number, y1: number, operation: number = OPS.fill): [number, unknown[]] =>
  [OPS.constructPath, [operation, [null], new Float32Array([x0, y0, x1, y1])]];

describe('text', () => {
  test('positions are fractions of the crop box from its top-left corner', async () => {
    const { width, height, runs } = await extract({ items: [{ str: 'Hello', x: 140, y: 550, width: 40 }] });
    expect([width, height]).toEqual([400, 600]);
    const expected = [0.1, 93 / 600, 0.2, 103 / 600];
    runs[0]!.bbox.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 9));
    expect(runs[0]).toMatchObject({ fontSize: 10 / 600, fontName: 'Example-Bold', bold: true, origin: 'digital' });
  });

  test('later chunks use the metrics that came with the first', async () => {
    const { runs } = await extract({ items: [{ str: 'One' }, { str: 'Two' }] });
    expect(runs[1]!.bbox).toEqual(runs[0]!.bbox);
  });

  test('waits for a font that the browser finishes loading late', async () => {
    const { runs } = await extract({ items: [{ str: 'Bold' }], operators: [[OPS.setFont, ['f1', 10]]], fontDelay: 30 });
    expect(runs[0]!.bold).toBe(true);
  });

  test('text outside the crop box is not on the page', async () => {
    const { runs } = await extract({ items: [{ str: 'Slug line', y: 20 }, { str: 'Visible' }] });
    expect(runs.map(({ text }) => text)).toEqual(['Visible']);
  });

  test('an excessive page is cut off with a warning', async () => {
    const { runs, warnings } = await extract({ items: Array.from({ length: maxTextRuns + 1 }, () => ({ str: 'e' })) });
    expect(runs).toHaveLength(maxTextRuns);
    expect(warnings).toEqual(['text-truncated']);
  });

  test('broken text and broken drawing are reported separately', async () => {
    expect((await extract({ brokenText: true })).warnings).toEqual(['text-unreadable']);
    const { runs, warnings } = await extract({ items: [{ str: 'Still here' }], operators: new Error('Broken operators') });
    expect(runs).toHaveLength(1);
    expect(warnings).toEqual(['graphics-unreadable']);
  });

  test('stops when cancelled', async () => {
    const controller = new AbortController();
    const pending = extractSourcePage(fakePage({ operators: [[OPS.setFont, ['f1', 10]]], fontDelay: 500 }), controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('graphics', () => {
  test('nearby bars form one region and distant drawing another', async () => {
    const { graphics } = await extract({ operators: [
      rectangle(200, 100, 220, 160), rectangle(230, 100, 250, 140), rectangle(200, 400, 260, 460),
    ] });
    expect(graphics).toHaveLength(2);
    expect(graphics.every(({ kind }) => kind === 'vector')).toBe(true);
  });

  test('white boxes and clipping paths are not drawing, and page colour is one backdrop', async () => {
    const { graphics } = await extract({ operators: [
      rectangle(100, 50, 500, 650), [OPS.setFillRGBColor, ['#ffffff']], rectangle(200, 100, 300, 200),
      [OPS.clip, []], rectangle(200, 300, 300, 400, OPS.endPath),
    ] });
    expect(graphics).toEqual([{ kind: 'vector', bbox: [0, 0, 1, 1] }]);
  });

  test('images follow the transform and stop at the clip', async () => {
    const { graphics, warnings } = await extract({ operators: [
      [OPS.save, []], [OPS.clip, []], rectangle(100, 350, 500, 650, OPS.endPath),
      [OPS.transform, [400, 0, 0, 600, 100, 50]], [OPS.paintImageXObject, ['img', 1, 1]], [OPS.restore, []],
    ] });
    expect(graphics).toEqual([{ kind: 'image', bbox: [0, 0, 1, 0.5] }]);
    expect(warnings).toEqual(['ocr-required']);
  });

  test('a page border does not swallow the chart inside it', async () => {
    const { graphics } = await extract({ operators: [
      rectangle(110, 60, 490, 640, OPS.stroke), rectangle(200, 200, 300, 300),
    ] });
    expect(graphics).toHaveLength(2);
  });
});

describe('marks in lines of text', () => {
  const glyphs = (text: string) => [...text].map((unicode) => ({ unicode, width: 500, isSpace: unicode === ' ' }));
  /** Ten-point text whose letters are five points wide, as in `items` and in the operators. */
  const line = (text: string, y = 600): { items: Item[]; operators: [number, unknown[]][] } => ({
    items: [{ str: text, x: 120, y, width: text.length * 5 }],
    operators: [[OPS.beginText, []], [OPS.setFont, ['f1', 10]], [OPS.setTextMatrix, [[1, 0, 0, 1, 120, y]]], [OPS.showText, [glyphs(text)]], [OPS.endText, []]],
  });

  test('a line through a word splits it off as struck', async () => {
    const { items, operators } = line('It may must go');
    const { runs, graphics, warnings } = await extract({ items, operators: [...operators, rectangle(135, 602.5, 150, 603.2)] });
    expect(runs.map(({ text, struck }) => [text.trim(), struck === true])).toEqual([['It', false], ['may', true], ['must go', false]]);
    expect([graphics, warnings]).toEqual([[], []]);
  });

  test('an underline is not a strike', async () => {
    const { items, operators } = line('It may must go');
    const { runs } = await extract({ items, operators: [...operators, rectangle(135, 598, 150, 598.7)] });
    expect(runs.some(({ struck }) => struck)).toBe(false);
  });

  test('a line that leaves the text on one side is reported as uncertain', async () => {
    const { items, operators } = line('It may must go');
    const { warnings } = await extract({ items, operators: [...operators, rectangle(170, 602.5, 220, 603.2)] });
    expect(warnings).toContain('meaning-marks-lost');
  });

  test('small drawings beside text are numbered by how they look', async () => {
    const lines = ['One item', 'Two items', 'Six items'].map((text, index) => line(text, 600 - index * 20));
    const box = (index: number): [number, unknown[]] => rectangle(108, 600 - index * 20, 114, 606 - index * 20);
    const tick: [number, unknown[]] = rectangle(109, 581, 111, 585);
    const { graphics } = await extract({
      items: lines.flatMap(({ items }) => items), operators: [...lines.flatMap(({ operators }) => operators), box(0), box(1), tick, box(2)],
    });
    const marks = graphics.map(({ mark }) => mark);
    expect(marks).toHaveLength(3);
    expect(marks[0]).toBe(marks[2]);
    expect(marks[1]).not.toBe(marks[0]);
  });

  test('letters of one width show a typewriter face without a name', async () => {
    const { items, operators } = line('return value');
    expect((await extract({ items, operators })).runs[0]!.monospaced).toBe(true);
  });
});

describe('annotations and rotation', () => {
  const rect = [150, 100, 250, 120];
  const warningsFor = async (annotations: object[] | Error) => (await extract({ items: [{ str: 'Text' }], annotations })).warnings;

  test('visible content is reported', async () => {
    expect(await warningsFor([{ subtype: 'Widget', rect, fieldType: 'Tx', fieldValue: 'Ada' }])).toEqual(['annotations-not-in-text']);
    expect(await warningsFor([{ subtype: 'Stamp', rect, hasAppearance: true }])).toEqual(['annotations-not-in-text']);
    expect(await warningsFor(new Error('Broken annotation'))).toEqual(['annotations-not-in-text']);
  });

  test('links, empty fields, hidden and outlying annotations are not', async () => {
    expect(await warningsFor([
      { subtype: 'Link', rect }, { subtype: 'Popup', rect }, { subtype: 'Widget', rect, fieldType: 'Tx', fieldValue: '' },
      { subtype: 'Stamp', rect, hasAppearance: true, annotationFlags: 2 }, { subtype: 'Stamp', rect: [0, 0, 20, 20], hasAppearance: true },
    ])).toEqual([]);
  });

  test('keeps the rotation of the page', async () => {
    expect((await extract({ rotate: 90 })).rotation).toBe(90);
    expect(await extract({})).not.toHaveProperty('rotation');
  });
});
