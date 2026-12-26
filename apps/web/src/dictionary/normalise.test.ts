import { describe, expect, it } from 'vitest';
import { cleanWord, compoundSpellings, dictionaryKey, regularBases, withoutClitic } from './normalise.ts';

describe('dictionaryKey', () => {
  it.each([
    ['  Running, ', 'running'],
    ['“Hello!”', 'hello'],
    ['o’clock', "o'clock"],
    ['dogs’', 'dogs'],
    ['naïve', 'naive'],
    ['CAFÉ', 'cafe'],
    ['ﬁnd', 'find'],
    ['re\u00adading', 'reading'],
    ['well\u2011known', 'well-known'],
    ['ice\n  cream', 'ice cream'],
    ['a.m.', 'a.m'],
    ['—', ''],
    ['', ''],
  ])('turns %j into %j', (text, key) => expect(dictionaryKey(text)).toBe(key));

  it('gives one key to composed and decomposed accents', () => {
    expect(dictionaryKey('re\u0301sume\u0301')).toBe(dictionaryKey('résumé'));
  });

  it('keeps case and accents in the cleaned spelling', () => {
    expect(cleanWord('(Señor)')).toBe('Señor');
  });
});

describe('regularBases', () => {
  const bases = (word: string) => regularBases(word).map(({ key, pos }) => `${key}/${pos}`);

  it.each([
    ['books', 'book/n'],
    ['boxes', 'box/n'],
    ['glasses', 'glass/n'],
    ['churches', 'church/n'],
    ['stories', 'story/n'],
    ['walked', 'walk/v'],
    ['hoped', 'hope/v'],
    ['tried', 'try/v'],
    ['making', 'make/v'],
    ['shipping', 'ship/v'],
    ['happier', 'happy/a'],
    ['largest', 'large/a'],
    ['reddest', 'red/a'],
  ])('offers the base of %s', (word, base) => expect(bases(word)).toContain(base));

  it.each(['glass', 'bus', 'axis', 'as', 'red'])('leaves %s alone', (word) => {
    expect(regularBases(word)).toEqual([]);
  });
});

describe('withoutClitic', () => {
  it.each([
    ["dog's", 'dog', 'possessive'],
    ["don't", 'do', 'contraction'],
    ["won't", 'will', 'contraction'],
    ["they'll", 'they', 'contraction'],
  ])('splits %s', (key, base, via) => expect(withoutClitic(key)).toEqual({ key: base, via }));

  it('returns null for a plain word', () => expect(withoutClitic('dog')).toBeNull());
});

it('offers the other spellings of a compound', () => {
  expect(compoundSpellings('ice-cream')).toEqual(['ice cream', 'icecream']);
  expect(compoundSpellings('river')).toEqual([]);
});
