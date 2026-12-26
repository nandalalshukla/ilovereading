import { OPS } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import { describe, expect, test, vi } from 'vitest';
import { extractSourcePage, maxTextRuns, nameDingbats } from './extract-page.ts';

type Item = { str: string; x?: number; y?: number; width?: number; font?: string };
type Options = { items?: Item[]; operators?: [number, unknown[]][] | Error; fontDelay?: number; brokenText?: boolean; annotations?: object[] | Error; rotate?: number; pictures?: Record<string, object | 'never' | null> };

/** Only the parts of a PDF.js page that extraction reads. The crop box starts at (100, 50). */
function fakePage({ items = [], operators = [[OPS.save, []]], fontDelay, brokenText, annotations = [], rotate = 0, pictures = {} }: Options) {
  const fonts = new Map<string, object>();
  const bold = { name: 'ABCDEF+Example-Bold', bold: true };
  if (fontDelay === undefined) fonts.set('f1', bold);
  return {
    pageNumber: 1,
    view: [100, 50, 500, 650],
    userUnit: 1,
    rotate,
    getAnnotations: () => annotations instanceof Error ? Promise.reject(annotations) : Promise.resolve(annotations),
    objs: { get: (id: string, callback: (picture: object | null) => void) => {
      const { [id]: picture = {} } = pictures;
      if (picture !== 'never') callback(picture);
    } },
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
    const expected = [0.1, 92 / 600, 0.2, 102 / 600];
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

  test('the ticks of ZapfDingbats are not read as the digits that stand for them', () => {
    expect(nameDingbats('4 8 l n')).toBe('✔ ✘ ● ■');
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

  const image = (id: string, [x, y, side]: [number, number, number]): [number, unknown[]][] =>
    [[OPS.save, []], [OPS.transform, [side, 0, 0, side, x, y]], [OPS.paintImageXObject, [id, 1, 1]], [OPS.restore, []]];

  test('a picture that could not be decoded is marked, and only that one', async () => {
    const { graphics, warnings } = await extract({
      items: [{ str: 'Text' }], pictures: { bad: null }, operators: [...image('good', [100, 50, 100]), ...image('bad', [300, 50, 100])],
    });
    expect(graphics.map(({ kind, missing }) => [kind, missing])).toEqual([['image', undefined], ['image', true]]);
    expect(warnings).toEqual(['graphics-omitted']);
  });

  test('a picture that never arrives does not hold up the page for ever', async () => {
    vi.useFakeTimers();
    try {
      const waiting = extract({ items: [{ str: 'Text' }], pictures: { slow: 'never' }, operators: image('slow', [100, 50, 100]) });
      await vi.advanceTimersByTimeAsync(31_000);
      expect((await waiting).warnings).toEqual(['graphics-unreadable']);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a page whose drawing was given up is reported', async () => {
    expect((await extract({ items: [{ str: 'Text' }], operators: [] })).warnings).toEqual(['graphics-unreadable']);
    expect((await extract({ operators: [] })).warnings).toEqual([]);
  });

  test('a chart on a frame or a coloured page is told apart from its background', async () => {
    const chart = [rectangle(150, 100, 170, 180), rectangle(190, 100, 210, 140), rectangle(230, 100, 250, 160)];
    const framed = await extract({ operators: [rectangle(120, 80, 480, 300), ...chart] });
    expect(framed.graphics).toMatchObject([{ kind: 'vector', parts: [[50 / 400, 470 / 600, 150 / 400, 550 / 600]] }]);
    const plain = await extract({ operators: [rectangle(120, 80, 480, 300), rectangle(120, 80, 480, 81), rectangle(120, 280, 480, 300)] });
    expect(plain.graphics[0]).not.toHaveProperty('parts');
  });

  test('a map as large as the page is not taken for its colour', async () => {
    const map: [number, unknown[]] = [OPS.constructPath, [OPS.stroke, [Float32Array.from({ length: 300 }, (_, index) => (index * 37) % 400)], new Float32Array([100, 50, 500, 650])]];
    expect((await extract({ operators: [map] })).graphics).toEqual([{ kind: 'vector', bbox: [0, 0, 1, 1], parts: [[0, 0, 1, 1]] }]);
    expect((await extract({ operators: [rectangle(100, 50, 500, 650)] })).graphics).toEqual([{ kind: 'vector', bbox: [0, 0, 1, 1] }]);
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

  test('a line through letters that cannot be matched with the text is reported as uncertain', async () => {
    const { items, operators } = line('It may must go');
    const { runs, warnings } = await extract({ items: [{ ...items[0]!, str: 'It can must go' }], operators: [...operators, rectangle(135, 602.5, 150, 603.2)] });
    expect(runs.some(({ struck }) => struck)).toBe(false);
    expect(warnings).toEqual(['meaning-marks-lost']);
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

  test('a line right above a letter becomes its bar', async () => {
    const { items, operators } = line('Let A be true');
    const { runs, graphics, warnings } = await extract({ items, operators: [...operators, rectangle(140, 608, 145, 608.5)] });
    expect(runs.map(({ text }) => text).join('')).toContain('A\u0305');
    expect([graphics, warnings]).toEqual([[], []]);
  });

  test('bars over two letters of one run both stay', async () => {
    const { items, operators } = line('Let A and B be true');
    const { runs } = await extract({ items, operators: [...operators, rectangle(140, 608, 145, 608.5), rectangle(170, 608, 175, 608.5)] });
    expect(runs.map(({ text }) => text).join('')).toBe('Let A\u0305 and B\u0305 be true');
  });

  test('an underline is no bar over the line below', async () => {
    const [above, below] = [line('Clark (1996)', 611), line('Let A be true', 600)];
    const { runs, warnings } = await extract({
      items: [...above.items, ...below.items], operators: [...above.operators, ...below.operators, rectangle(150, 609, 180, 609.5)],
    });
    expect(runs.map(({ text }) => text).join('')).not.toContain('\u0305');
    expect(warnings).toEqual([]);
  });

  test('text outside the clip is noted but not read', async () => {
    const [shown, hidden] = [line('Over the mountains'), line('Figure 7', 300)];
    const { runs, unseen } = await extract({
      items: [...shown.items, ...hidden.items],
      operators: [...shown.operators, [OPS.save, []], [OPS.clip, []], rectangle(100, 500, 500, 650, OPS.endPath), ...hidden.operators, [OPS.restore, []]],
    });
    expect([runs, unseen].map((own) => own?.map(({ text }) => text))).toEqual([['Over the mountains'], ['Figure 7']]);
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

  test('entries keep their place and what was entered', async () => {
    const { entries } = await extract({ items: [{ str: 'Text' }], annotations: [
      { subtype: 'Widget', rect, fieldType: 'Tx', fieldValue: ' Ada ' },
      { subtype: 'Widget', rect, checkBox: true, fieldValue: 'Yes', exportValue: 'Yes' },
      { subtype: 'Widget', rect, checkBox: true, fieldValue: 'Off', exportValue: 'Yes' },
      { subtype: 'Widget', rect, radioButton: true, fieldValue: 'red', buttonValue: 'blue' },
      { subtype: 'Text', rect, contentsObj: { str: 'Ask again' } },
      { subtype: 'Ink', rect, hasAppearance: true },
      { subtype: 'Highlight', rect, hasAppearance: true },
    ] });
    expect(entries!.map(({ text, tickBox }) => [text, tickBox])).toEqual([
      ['Ada', undefined], ['☑', true], ['☐', true], ['☐', true], ['Ask again', undefined], [undefined, undefined],
    ]);
    entries![0]!.bbox.forEach((value, index) => expect(value).toBeCloseTo([50 / 400, 530 / 600, 150 / 400, 550 / 600][index]!, 9));
    expect(await extract({ annotations: [] })).not.toHaveProperty('entries');
  });

  test('keeps the rotation of the page', async () => {
    expect((await extract({ rotate: 90 })).rotation).toBe(90);
    expect(await extract({})).not.toHaveProperty('rotation');
  });
});
