// Shared by the browser lookup and scripts/dictionary-build.mjs, which Node runs
// with type stripping. A different key on either side would lose entries.

export type PartOfSpeech = 'n' | 'v' | 'a' | 'r';

export interface BaseCandidate {
  key: string;
  pos: PartOfSpeech;
}

const invisible = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;
const apostrophes = /[\u2018\u2019\u201b\u02bc\u00b4\u0060\uff07]/g;
const hyphens = /[\u2010-\u2012\u2212]/g;
const outerPunctuation = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/** The spelling as typed, without the marks that come from typesetting. */
export function cleanWord(text: string) {
  return text
    .replace(invisible, '')
    .replace(apostrophes, "'")
    .normalize('NFKC')
    .replace(hyphens, '-')
    .replace(/\s+/g, ' ')
    .replace(outerPunctuation, '');
}

/** The lookup key: cleaned, lower case and without diacritics. */
export function dictionaryKey(text: string) {
  return cleanWord(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

// WordNet holds nouns, verbs, adjectives and adverbs. These closed-class words
// are missing from it, or present only as an unrelated homograph (he: helium).
const functionWords = new Set((
  'a an the this that these those my your his her its our their whose '
  + 'i me we us you he him she it they them who whom which what mine yours hers ours theirs '
  + 'myself yourself himself herself itself ourselves yourselves themselves '
  + 'anybody anyone anything everybody everyone everything nobody nothing somebody someone something none '
  + 'and or nor but if because although though unless until while whereas whether since than lest '
  + 'of to in on at by for from with without into onto upon within about against among amongst between '
  + 'during through throughout toward towards under over above below beneath beside besides beyond '
  + 'across after before behind near off out per via as am '
  + 'when whenever where wherever how however whatever whoever whichever else others ye thou thee thy '
  + 'would could should might must shall may can will ought'
).split(' '));

export function isFunctionWord(key: string) {
  return functionWords.has(key);
}

// The detachment rules documented in WordNet's morphy(7WN), plus consonant
// doubling and -y changes, which morphy covers with exception lists.
const rules: readonly [suffix: string, ending: string, pos: PartOfSpeech][] = [
  ['s', '', 'n'],
  ['ses', 's', 'n'],
  ['xes', 'x', 'n'],
  ['zes', 'z', 'n'],
  ['ches', 'ch', 'n'],
  ['shes', 'sh', 'n'],
  ['oes', 'o', 'n'],
  ['men', 'man', 'n'],
  ['ies', 'y', 'n'],
  ['s', '', 'v'],
  ['ies', 'y', 'v'],
  ['es', '', 'v'],
  ['ied', 'y', 'v'],
  ['ed', 'e', 'v'],
  ['ed', '', 'v'],
  ['ing', 'e', 'v'],
  ['ing', '', 'v'],
  ['ier', 'y', 'a'],
  ['iest', 'y', 'a'],
  ['er', '', 'a'],
  ['er', 'e', 'a'],
  ['est', '', 'a'],
  ['est', 'e', 'a'],
];

/** Regular base forms to try. The caller keeps those that are real entries. */
export function regularBases(key: string): BaseCandidate[] {
  const found = new Map<string, BaseCandidate>();
  const add = (base: string, pos: PartOfSpeech) => {
    if (base.length > 1 && base !== key) found.set(`${pos}:${base}`, { key: base, pos });
  };
  for (const [suffix, ending, pos] of rules) {
    if (!key.endsWith(suffix) || (suffix === 's' && /(ss|us|is)$/.test(key))) continue;
    const stem = key.slice(0, -suffix.length);
    if (stem.length < 2) continue;
    add(stem + ending, pos);
    if (!ending && suffix !== 's' && suffix !== 'es' && /([bcdfghjklmnpqrstvwxz])\1$/.test(stem)) {
      add(stem.slice(0, -1), pos);
    }
  }
  return [...found.values()];
}

const irregularNegatives = new Map([["won't", 'will'], ["can't", 'can'], ["shan't", 'shall'], ['cannot', 'can']]);

/** Removes one 's or contraction ending, or returns null. The key of dogs' is already dogs. */
export function withoutClitic(key: string) {
  const negative = irregularNegatives.get(key) ?? (key.endsWith("n't") ? key.slice(0, -3) : null);
  if (negative) return { key: negative, via: 'contraction' as const };
  const contraction = /^(.+)'(?:ll|re|ve|d|m)$/.exec(key);
  if (contraction?.[1]) return { key: contraction[1], via: 'contraction' as const };
  if (key.endsWith("'s")) return { key: key.slice(0, -2), via: 'possessive' as const };
  return null;
}

/** Other ways to write a compound: ice-cream, ice cream, icecream. */
export function compoundSpellings(key: string) {
  if (!/[- ]/.test(key)) return [];
  return [key.replace(/-/g, ' '), key.replace(/ /g, '-'), key.replace(/[- ]/g, '')]
    .filter((spelling) => spelling !== key);
}
