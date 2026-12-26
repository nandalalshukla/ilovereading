// Test support: small source pages of 400 by 600 points, built by hand.
import { expect } from 'vitest';
import type { Block, NormBox, ReflowDocument, SourcePage, TextRun } from './model.ts';
import { reconstruct } from './reconstruct.ts';

export const [width, height] = [400, 600];

export function run(text: string, x: number, y: number, options: Partial<TextRun> & { size?: number; runWidth?: number } = {}): TextRun {
  const { size = 10, runWidth = text.length * size * 0.5, ...rest } = options;
  return {
    text, origin: 'digital', fontSize: size / height,
    bbox: [x / width, (y - size * 0.8) / height, (x + runWidth) / width, (y + size * 0.2) / height],
    ...rest,
  };
}

export function page(runs: TextRun[], options: Partial<SourcePage> = {}): SourcePage {
  return { pageIndex: 0, width, height, runs, graphics: [], warnings: [], ...options };
}

export const words = (text: string, x: number, y: number, options: Partial<TextRun> & { size?: number } = {}) => {
  const { size = 10 } = options;
  let at = x;
  return text.split(' ').map((word) => {
    const placed = run(word, at, y, { origin: 'ocr', confidence: 91, ...options });
    at += (word.length + 1) * size * 0.5;
    return placed;
  });
};

export const box = (x0: number, y0: number, x1: number, y1: number): NormBox => [x0 / width, y0 / height, x1 / width, y1 / height];
export const text = (block: Block) => block.type === 'region' ? `[${block.kind}] ${block.extractedText}` : block.text;
export const texts = (document: ReflowDocument) => document.blocks.map(text);

export const inline = (document: ReflowDocument) => document.blocks.flatMap((block) =>
  block.type === 'region' ? [] : (block.inlineRegions ?? []).map(({ kind, at }) => [kind, at]));

export function expectComplete(pages: SourcePage[]) {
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

export const prose = [
  'The ferry left before the fog had lifted from the',
  'water, and nobody on the quay could say how many',
  'passengers it carried or which way it had turned.',
];
export const column = (x: number, y: number, lines = prose) => lines.map((line, index) => run(line, x, y + index * 13, { runWidth: 150, size: 7 }));
