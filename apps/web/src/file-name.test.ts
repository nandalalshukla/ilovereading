import { expect, it } from 'vitest';
import { displayName } from './file-name';

it('leaves out marks that could disguise a file name', () => {
  expect(displayName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
  expect(displayName('a\u0000b\nc\u2028d\u2066e\u2069\u0085.pdf')).toBe('abcde.pdf');
  expect(displayName('\u202E\u0007')).toBe('Unnamed file');
});

it('keeps ordinary names and isolates right-to-left ones', () => {
  expect(displayName('Émile — 小説 👩‍🚀 (2).pdf')).toBe('Émile — 小説 👩‍🚀 (2).pdf');
  expect(displayName('كتاب.pdf')).toBe('\u2068كتاب.pdf\u2069');
});
