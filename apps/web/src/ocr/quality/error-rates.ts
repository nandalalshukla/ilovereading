/** Curly quotes, dash styles and spacing are typography, not reading errors. Case still counts. */
export function normalizeForComparison(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐-―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Edit distance, plus which items of `actual` match `expected` in the cheapest alignment. */
export function align<T>(expected: readonly T[], actual: readonly T[]) {
  const width = actual.length + 1;
  const costs = new Uint32Array((expected.length + 1) * width);
  const cost = (i: number, j: number) => costs[i * width + j] ?? 0;
  for (let i = 0; i <= expected.length; i += 1) costs[i * width] = i;
  for (let j = 0; j <= actual.length; j += 1) costs[j] = j;
  for (let i = 1; i <= expected.length; i += 1) {
    for (let j = 1; j <= actual.length; j += 1) {
      const substitution = cost(i - 1, j - 1) + (expected[i - 1] === actual[j - 1] ? 0 : 1);
      costs[i * width + j] = Math.min(substitution, cost(i - 1, j) + 1, cost(i, j - 1) + 1);
    }
  }
  const matched = new Array<boolean>(actual.length).fill(false);
  let i = expected.length;
  let j = actual.length;
  while (i > 0 && j > 0) {
    const same = expected[i - 1] === actual[j - 1];
    if (cost(i, j) === cost(i - 1, j - 1) + (same ? 0 : 1)) {
      matched[j - 1] = same;
      i -= 1;
      j -= 1;
    } else if (cost(i, j) === cost(i - 1, j) + 1) i -= 1;
    else j -= 1;
  }
  return { distance: cost(expected.length, actual.length), matched };
}

/** Character and word error rates as fractions of the expected text, and a verdict per word read. */
export function errorRates(expectedText: string, actualWords: readonly string[]) {
  const expected = normalizeForComparison(expectedText);
  const words = actualWords.map(normalizeForComparison);
  const actual = words.join(' ');
  const expectedWords = expected.split(' ');
  const { distance, matched } = align(expectedWords, words);
  return {
    cer: align([...expected], [...actual]).distance / expected.length,
    wer: distance / expectedWords.length,
    correct: matched,
  };
}
