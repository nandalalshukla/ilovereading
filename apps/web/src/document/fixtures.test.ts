import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { maxImagePixels } from '../pdf-assets.ts';
import { extractSourcePage } from './extract-page.ts';
import { loadReflowDocument } from './load-document.ts';
import { isTextBlock } from './model.ts';
import type { Block, InlineRegion, InlineStyle, NormBox, ReflowDocument, RegionBlock, SourcePage } from './model.ts';
import { reconstruct } from './reconstruct.ts';
import { buildVocabulary, joinsWithoutHyphen } from './text.ts';

/** A small picture between the words, and the text that follows it. */
type ExpectedInline = { kind: InlineRegion['kind']; before: string; bbox: NormBox; text?: string };
type ExpectedText = { type: 'heading' | 'paragraph' | 'listItem' | 'caption'; level?: number; pageIndex: number; text: string; styles?: { kind: InlineStyle['kind']; text: string }[]; inline?: ExpectedInline[] };
type ExpectedRegion = { type: 'region'; kind: string; pageIndex: number; bbox: NormBox; contains: string[]; loss?: RegionBlock['loss'] };
type Expected = {
  fixture: string;
  password?: string;
  pages: number;
  blocks: (ExpectedText | ExpectedRegion)[];
  excluded: { pageIndex: number; reason: string; text: string }[];
  warnings: Record<string, string[]>;
  /** Reasons for drawing that is left out on purpose. Rules between lines are not listed. */
  omitted?: string[];
  absent?: string[];
  /** Authored paragraphs with "~" at every permitted hyphenation point. */
  marked?: string[];
  error?: string;
};

const directory = new URL('../../../../fixtures/expected/', import.meta.url);
const expectations = readdirSync(directory)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(new URL(name, directory), 'utf8')) as Expected);
const signal = new AbortController().signal;
// All fixtures load at once, one of them with a picture of 35 million pixels.
vi.setConfig({ testTimeout: 30_000 });
/** In Node, PDF.js reads its own files from the disk. The build ships the same ones. */
const pdfFiles = fileURLToPath(new URL('../../node_modules/pdfjs-dist/', import.meta.url)).replaceAll('\\', '/');

function open(fixture: string, password?: string) {
  const data = new Uint8Array(readFileSync(new URL(`../../public/fixtures/${fixture}`, import.meta.url)));
  return getDocument({
    data, maxImageSize: maxImagePixels, wasmUrl: `${pdfFiles}wasm/`, cMapUrl: `${pdfFiles}cmaps/`, standardFontDataUrl: `${pdfFiles}standard_fonts/`,
    enableXfa: false, stopAtErrors: true, fontExtraProperties: true, verbosity: 0, ...(password ? { password } : {}),
  });
}

async function load({ fixture, password }: Expected) {
  const task = open(fixture, password);
  const pdf = await task.promise;
  try {
    return await loadReflowDocument(pdf as unknown as PDFDocumentProxy, signal);
  } finally {
    await task.destroy();
  }
}

/** Levenshtein distance. The band around the diagonal doubles until it holds the answer, because whole books are compared. */
function editDistance(a: string, b: string) {
  for (let band = Math.max(16, Math.abs(a.length - b.length)); ; band *= 2) {
    let row = new Uint32Array(b.length + 2).fill(band * 2);
    for (let j = 0; j <= Math.min(b.length, band); j += 1) row[j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      const next = new Uint32Array(b.length + 2).fill(band * 2);
      if (i <= band) next[0] = i;
      for (let j = Math.max(1, i - band); j <= Math.min(b.length, i + band); j += 1) {
        next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      row = next;
    }
    if (row[b.length]! <= band) return row[b.length]!;
  }
}

/** Longest common subsequence, so one missing block does not count as every later block being wrong. */
function commonOrder(expected: readonly string[], actual: readonly string[]) {
  const table = Array.from({ length: expected.length + 1 }, () => new Uint32Array(actual.length + 1));
  for (let i = 1; i <= expected.length; i += 1) {
    for (let j = 1; j <= actual.length; j += 1) {
      table[i]![j] = expected[i - 1] === actual[j - 1]
        ? table[i - 1]![j - 1]! + 1
        : Math.max(table[i - 1]![j]!, table[i]![j - 1]!);
    }
  }
  return table[expected.length]![actual.length]!;
}

const label = (block: Block | ExpectedText | ExpectedRegion) => block.type === 'region'
  ? `[${block.kind} ${'sources' in block ? block.sources[0]!.pageIndex : block.pageIndex}]`
  : block.text;

function intersectionOver(expected: NormBox, actual: NormBox) {
  const width = Math.min(expected[2], actual[2]) - Math.max(expected[0], actual[0]);
  const height = Math.min(expected[3], actual[3]) - Math.max(expected[1], actual[1]);
  return Math.max(0, width) * Math.max(0, height) / ((expected[2] - expected[0]) * (expected[3] - expected[1]));
}

function measure(expected: Expected, document: ReflowDocument) {
  const wantedText = expected.blocks.flatMap((block) => block.type === 'region' ? [] : [block.text]).join('\n');
  const actualText = document.blocks.filter(isTextBlock).map(({ text }) => text).join('\n');
  const wanted = expected.blocks.map(label);
  const types = expected.blocks.flatMap((block) => {
    if (block.type === 'region') return [];
    const found = document.blocks.find((candidate) => isTextBlock(candidate) && candidate.text === block.text);
    return found ? [found.type === block.type] : [];
  });
  const regions = expected.blocks.filter((block) => block.type === 'region').map((wantedRegion) => {
    return Math.max(0, ...document.blocks.map((block) => {
      if (block.type !== 'region' || block.kind !== wantedRegion.kind || block.sources[0]!.pageIndex !== wantedRegion.pageIndex) return 0;
      const tokens = block.extractedText.split(/\s+/);
      const hasText = wantedRegion.contains.every((part) =>
        block.extractedText.includes(part) && (part.length > 1 || tokens.some((token) => token.includes(part))));
      return hasText ? intersectionOver(wantedRegion.bbox, block.sources[0]!.bbox) : 0;
    }));
  });
  return {
    characterErrorRate: wantedText ? editDistance(wantedText, actualText) / wantedText.length : 0,
    blockOrder: commonOrder(wanted, document.blocks.map(label)) / Math.max(wanted.length, document.blocks.length),
    typeAccuracy: types.length > 0 ? types.filter(Boolean).length / types.length : null,
    regionCoverage: regions.length > 0 ? regions.reduce((total, value) => total + value, 0) / regions.length : null,
  };
}

/** Accepted quality per fixture. academic.pdf prints its section headings exactly like body text. */
const limits: Record<string, { characterErrorRate: number; blockOrder: number; typeAccuracy: number }> = {
  'academic.pdf': { characterErrorRate: 0, blockOrder: 1, typeAccuracy: 0.6 },
  'novel.pdf': { characterErrorRate: 0.001, blockOrder: 0.95, typeAccuracy: 1 },
  'two-column.pdf': { characterErrorRate: 0.001, blockOrder: 0.95, typeAccuracy: 1 },
};

const report: Record<string, unknown>[] = [];
afterAll(() => {
  if (process.env.REPORT) console.table(report);
});

describe.each(expectations.filter(({ error }) => !error))('$fixture', (expected) => {
  const loaded = load(expected);

  test('matches the authored text, order, types and regions', async () => {
    const result = measure(expected, await loaded);
    report.push({ fixture: expected.fixture, ...result });
    const limit = limits[expected.fixture] ?? { characterErrorRate: 0, blockOrder: 1, typeAccuracy: 1 };
    expect(result.characterErrorRate).toBeLessThanOrEqual(limit.characterErrorRate);
    expect(result.blockOrder).toBeGreaterThanOrEqual(limit.blockOrder);
    expect(result.typeAccuracy ?? 1).toBeGreaterThanOrEqual(limit.typeAccuracy);
    expect(result.regionCoverage ?? 1).toBeGreaterThanOrEqual(0.98);
  });

  test('accounts for every run and warning', async () => {
    const { coverage, blocks } = await loaded;
    expect(coverage).toHaveLength(expected.pages);
    for (const page of coverage) {
      expect(page.inBlocks + page.inRegions + page.excluded.length).toBe(page.totalRuns);
      expect(page.warnings).toEqual(expected.warnings[page.pageIndex] ?? []);
    }
    expect(coverage.flatMap(({ pageIndex, excluded }) =>
      excluded.map(({ reason, text }) => `${pageIndex} ${reason} ${text}`)).sort())
      .toEqual(expected.excluded.map(({ pageIndex, reason, text }) => `${pageIndex} ${reason} ${text}`).sort());
    expect(coverage.flatMap(({ omittedGraphics = [] }) => omittedGraphics.flatMap(({ reason }) => reason === 'decoration' ? [] : [reason])))
      .toEqual(expected.omitted ?? []);
    const losses = (own: readonly (Block | ExpectedText | ExpectedRegion)[]) => own.flatMap((block) => block.type === 'region' && block.loss ? [block.loss] : []);
    expect(losses(blocks)).toEqual(losses(expected.blocks));
    for (const text of expected.absent ?? []) expect(JSON.stringify(blocks)).not.toContain(text);
  });

  test('keeps raised, lowered and crossed-out text, and invents none', async () => {
    const styled = (await loaded).blocks.flatMap((block) => isTextBlock(block) && block.styles
      ? [{ text: block.text, styles: block.styles.map(({ kind, start, end }) => ({ kind, text: block.text.slice(start, end) })) }]
      : []);
    expect(styled).toEqual(expected.blocks.flatMap((block) =>
      block.type !== 'region' && block.styles ? [{ text: block.text, styles: block.styles }] : []));
  });

  test('keeps small pictures in the line they belong to, and invents none', async () => {
    const pictures = (await loaded).blocks.flatMap((block) => isTextBlock(block) ? (block.inlineRegions ?? []).map((region) => ({ block, region })) : []);
    const wanted = expected.blocks.flatMap((block) => block.type === 'region' ? [] : (block.inline ?? []).map((region) => ({ text: block.text, region })));
    expect(pictures.map(({ block, region }) => ({ kind: region.kind, text: region.extractedText, before: block.text.slice(region.at), block: block.text })))
      .toEqual(wanted.map(({ text, region }) => ({ kind: region.kind, text: region.text, before: region.before, block: text })));
    for (const [index, { region }] of pictures.entries()) expect(intersectionOver(wanted[index]!.region.bbox, region.bbox)).toBeGreaterThan(0.95);
  });

  test('covers each text with ordered spans and unique, repeatable IDs', async () => {
    const document = await loaded;
    expect(new Set(document.blocks.map(({ id }) => id)).size).toBe(document.blocks.length);
    for (const block of document.blocks) {
      if (!isTextBlock(block)) {
        expect(block.sources).toHaveLength(1);
        continue;
      }
      let offset = 0;
      for (const { start, end, bbox } of block.sources) {
        expect(start).toBe(offset);
        expect(end).toBeGreaterThan(start);
        expect(bbox.every((value) => value >= 0 && value <= 1) && bbox[0] < bbox[2] && bbox[1] < bbox[3]).toBe(true);
        offset = end;
      }
      expect(offset).toBe(block.text.length);
    }
    expect(await load(expected)).toEqual(document);
  });
});

/** The same page as OCR would report it: tight boxes around words, an estimated line height, no fonts. */
function asRecognized(page: SourcePage): SourcePage {
  const runs = page.runs.flatMap((run, line) => [...run.text.matchAll(/\S+/g)].map(({ 0: word, index }) => {
    const [x0, y0, x1, y1] = run.bbox;
    const at = (offset: number) => x0 + (x1 - x0) * offset / run.text.trimEnd().length;
    const top = /[A-Zbdfhklt“”‘’\d]/.test(word) ? y0 : y0 + (y1 - y0) * 0.22;
    const bottom = /[gjpqy,]/.test(word) ? y1 : y1 - (y1 - y0) * 0.2;
    return {
      text: word, origin: 'ocr' as const, confidence: 90, fontSize: run.fontSize * (0.94 + (line * 7 % 13) / 100),
      bbox: [at(index), top, at(index + word.length), bottom] as const,
    };
  }));
  return { ...page, runs };
}

test.each([['novel.pdf', 0.005, 0.9], ['two-column.pdf', 0.01, 0.8]])('%s survives as word boxes without fonts', async (fixture, errors, order) => {
  const expected = expectations.find((candidate) => candidate.fixture === fixture)!;
  const task = open(fixture);
  const pdf = await task.promise as unknown as PDFDocumentProxy;
  const pages: SourcePage[] = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    pages.push(asRecognized(await extractSourcePage(await pdf.getPage(number), signal)));
  }
  await task.destroy();
  const document = reconstruct(pages);
  if (process.env.REPORT === 'blocks') console.log(document.blocks.map((block) => `${block.type} ${label(block)}`).join('\n'));
  const result = measure(expected, document);
  report.push({ fixture: `${fixture} as words`, ...result });
  for (const page of document.coverage) expect(page.inBlocks + page.inRegions + page.excluded.length).toBe(page.totalRuns);
  expect(result.characterErrorRate).toBeLessThanOrEqual(errors);
  expect(result.blockOrder).toBeGreaterThanOrEqual(order);
});

describe('loading', () => {
  test('reports each page and stops when cancelled', async () => {
    const task = open('novel.pdf');
    const pdf = await task.promise as unknown as PDFDocumentProxy;
    const controller = new AbortController();
    const seen: number[] = [];
    const loading = loadReflowDocument(pdf, controller.signal, (done, total) => {
      seen.push(done / total);
      if (done === 3) controller.abort();
    });
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual([1 / pdf.numPages, 2 / pdf.numPages, 3 / pdf.numPages]);
    await task.destroy();
  });

  test('a page that cannot be read becomes a page region and the others load', async () => {
    const task = open('single-column.pdf');
    const pdf = await task.promise as unknown as PDFDocumentProxy;
    const damaged = {
      numPages: pdf.numPages,
      getPage: (number: number) => number === 1 ? Promise.reject(new Error('Broken page')) : pdf.getPage(number),
    } as unknown as PDFDocumentProxy;
    const document = await loadReflowDocument(damaged, signal);
    expect(document.blocks.map(({ type }) => type)).toEqual(['region', 'paragraph']);
    expect(document.coverage[0]!.warnings).toEqual(['text-unreadable', 'graphics-unreadable', 'page-damaged']);
    await task.destroy();
  });
});

describe('unreadable files', () => {
  test('password.pdf asks for its password', async () => {
    await expect(open('password.pdf').promise).rejects.toMatchObject({ name: 'PasswordException', code: 1 });
    await expect(open('password.pdf', 'wrong').promise).rejects.toMatchObject({ name: 'PasswordException', code: 2 });
  });

  test('corrupt.pdf fails with a typed error', async () => {
    const expected = expectations.find(({ fixture }) => fixture === 'corrupt.pdf')!;
    await expect(open('corrupt.pdf').promise).rejects.toMatchObject({ name: expected.error });
  });
});

test('line-end hyphens: no authored compound is destroyed and most broken words rejoin', () => {
  const kept: string[] = [];
  const destroyed: string[] = [];
  let breaks = 0;
  let compounds = 0;
  for (const { marked: paragraphs = [] } of expectations) {
    // The word under test is left out of the evidence, as if this were its only appearance.
    const words = paragraphs.join(' ').split(' ');
    for (const word of words.filter((word) => /~|\p{L}-\p{L}/u.test(word))) {
      const others = words.filter((other) => other !== word).map((other) => other.replaceAll('~', ''));
      const vocabulary = buildVocabulary([others.join(' ')]);
      for (const { index, 0: mark } of word.matchAll(/~|(?<=\p{L})-(?=\p{L})/gu)) {
        const before = `${word.slice(0, index).replaceAll('~', '')}-`;
        const after = word.slice(index + 1).replaceAll('~', '');
        const joined = joinsWithoutHyphen(before, after, vocabulary);
        if (mark === '~') {
          breaks += 1;
          if (!joined) kept.push(before + after);
        } else {
          compounds += 1;
          if (joined) destroyed.push(before + after);
        }
      }
    }
  }
  if (process.env.REPORT) console.log({ breaks, kept, compounds, destroyed });
  expect(destroyed).toEqual([]);
  expect(kept.length / breaks).toBeLessThan(0.2);
});
