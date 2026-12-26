import { describe, expect, it } from 'vitest';
import { errorRates } from './error-rates';

describe('errorRates', () => {
  it('ignores quote style and spacing but counts case', () => {
    expect(errorRates('“You  could,” said\nher brother', ['"You', 'could,"', 'said', 'her', 'brother']))
      .toEqual({ cer: 0, wer: 0, correct: [true, true, true, true, true] });
    expect(errorRates('The', ['the'])).toMatchObject({ cer: 1 / 3, wer: 1 });
  });

  it('marks the substituted, inserted and missing words', () => {
    expect(errorRates('the river is calm', ['the', 'rivcr', 'is', '|', 'calm'])).toEqual({
      cer: 3 / 17, wer: 2 / 4, correct: [true, false, true, false, true],
    });
    expect(errorRates('the river is calm', ['the', 'calm'])).toMatchObject({ wer: 0.5, correct: [true, true] });
  });

  it('reports a blank result as a total loss', () => {
    expect(errorRates('calm', [])).toEqual({ cer: 1, wer: 1, correct: [] });
  });
});
