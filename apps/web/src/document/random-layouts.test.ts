import { describe, expect, test } from 'vitest';
import type { ReflowDocument } from './model.ts';
import { layoutKinds, proseKinds, randomLayout } from './random-layouts.ts';
import { reconstruct } from './reconstruct.ts';

const plain = (text: string) => text.replace(/[\s-]/g, '');

/** Whether the text is in an order that a reader accepts, is kept as a picture, or comes with a warning. */
function judge({ blocks, coverage }: ReflowDocument, orders: readonly string[][]): 'text' | 'picture' | 'warned' | 'wrong' {
  if (coverage.some(({ warnings }) => warnings.length > 0)) return 'warned';
  const accepted = orders.map((order) => plain(order.join('')));
  if (blocks.every(({ type }) => type !== 'region')) {
    return accepted.includes(plain(blocks.map((block) => block.type === 'region' ? '' : block.text).join(''))) ? 'text' : 'wrong';
  }
  // What stands around a picture must keep its order.
  return accepted.some((whole) => {
    let from = 0;
    return blocks.every((block) => {
      if (block.type === 'region') return true;
      const at = whole.indexOf(plain(block.text), from);
      from = at + plain(block.text).length;
      return at >= 0;
    });
  }) ? 'picture' : 'wrong';
}

/** Larger runs are described in docs/agents/reconstruction.md: LAYOUTS=600 pnpm exec vitest run random-layouts */
const count = Number(process.env.LAYOUTS ?? 12);
const results = Object.fromEntries(layoutKinds.map((kind) => [kind, Array.from({ length: count }, (_, seed) => {
  const { page, orders } = randomLayout(kind, seed);
  return judge(reconstruct([page]), orders);
})]));

describe('random layouts', () => {
  test.each(layoutKinds)('%s are read in order or come with a warning', (kind) => {
    const wrong = results[kind]!.flatMap((result, seed) => result === 'wrong' ? [seed] : []);
    // Seen at most once in a hundred pages of the hardest kinds, and never in a short run.
    expect(wrong.length, `seeds ${wrong.join(', ')}`).toBeLessThanOrEqual(Math.floor(count / 100));
  });

  test('ordinary columns of prose become text', () => {
    const prose = proseKinds.flatMap((kind) => results[kind]!);
    expect(prose.filter((result) => result === 'text').length / prose.length).toBeGreaterThanOrEqual(0.98);
  });

  test('questions, lists, laws and old books become text as well', () => {
    const kinds = [
      'questionsDown', 'questionsAcross', 'shortItemsDown', 'glossary', 'cv', 'weeklyPlan', 'form', 'dialogue',
      'recitals', 'ruledColumns', 'dropCapitals', 'bibliography', 'raisedRuns', 'scannedPage',
    ] as const;
    for (const kind of kinds) {
      expect(results[kind]!.filter((result) => result === 'text').length / count, kind).toBeGreaterThanOrEqual(0.9);
    }
  });
});
