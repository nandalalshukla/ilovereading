import {
  cleanWord, compoundSpellings, dictionaryKey, isFunctionWord, regularBases, withoutClitic,
} from './normalise.ts';
import type { PartOfSpeech } from './normalise.ts';
import type { PackRecord, RawEntry } from './pack-format.ts';
import { PackDamagedError, PackMissingError } from './pack-reader.ts';
import type { MissingReason, PackReader } from './pack-reader.ts';

export type PartOfSpeechName = 'noun' | 'verb' | 'adjective' | 'adverb';

export interface Example {
  text: string;
  /** Author or work, when the dataset names one. */
  source: string | null;
}

export interface Sense {
  definition: string;
  examples: Example[];
  synonyms: string[];
}

export interface DictionaryEntry {
  headword: string;
  /** How the word led to this headword. Null when the word itself is the headword. */
  baseOf: 'inflection' | 'possessive' | 'contraction' | 'spelling' | null;
  groups: { partOfSpeech: PartOfSpeechName; senses: Sense[] }[];
}

/** `word` is the cleaned spelling that was looked up. */
export type LookupResult =
  | { status: 'found'; word: string; entries: DictionaryEntry[]; functionWord: boolean }
  | { status: 'no-entry'; word: string; functionWord: boolean }
  /** The input has no letters or digits, such as an emoji. */
  | { status: 'no-word'; word: '' }
  | { status: 'pack-missing'; word: string; reason: MissingReason }
  | { status: 'pack-damaged'; word: string; file: string };

export interface PackCredits {
  title: string;
  version: string;
  attribution: string;
  changes: string;
  licenceName: string;
  licenceUrl: string;
}

const posNames: Record<PartOfSpeech, PartOfSpeechName> = {
  n: 'noun', v: 'verb', a: 'adjective', r: 'adverb',
};
// The longest key in the 2026 pack is 71 characters. A longer query is a selection, not a word.
const maxKeyLength = 80;

type Via = DictionaryEntry['baseOf'];

function toEntries(raw: RawEntry[], baseOf: Via) {
  const entries = new Map<string, DictionaryEntry>();
  for (const [headword, pos, senses] of raw) {
    let entry = entries.get(headword);
    if (!entry) entries.set(headword, entry = { headword, baseOf, groups: [] });
    entry.groups.push({
      partOfSpeech: posNames[pos],
      senses: senses.map(([definition, examples, synonyms]) => ({
        definition,
        examples: examples.map((example) => typeof example === 'string'
          ? { text: example, source: null }
          : { text: example[0], source: example[1] }),
        synonyms,
      })),
    });
  }
  return [...entries.values()];
}

/** Puts the spelling as typed first, then lower case, so Polish and polish each lead with their own sense. */
function sortBySpelling(entries: DictionaryEntry[], word: string) {
  const rank = ({ headword }: DictionaryEntry) =>
    headword === word ? 0 : headword === headword.toLowerCase() ? 1 : 2;
  return entries.sort((a, b) => rank(a) - rank(b));
}

async function entriesFor(reader: PackReader, key: string, word: string, via: Via) {
  const record: PackRecord | null = await reader.readRecord(key);
  const direct = sortBySpelling(toEntries(record?.entries ?? [], via), word);

  const wanted = new Map<string, Set<PartOfSpeech>>();
  const want = (base: string, pos: PartOfSpeech) => {
    const poses = wanted.get(base) ?? new Set();
    wanted.set(base, poses.add(pos));
  };
  const irregular = record?.bases ?? [];
  for (const [base, pos] of irregular) want(base, pos);
  if (!isFunctionWord(key)) {
    const isAdjective = record?.entries.some(([, pos]) => pos === 'a');
    for (const { key: base, pos } of regularBases(key)) {
      if (irregular.some(([, irregularPos]) => irregularPos === pos)) continue;
      // "larger" leads to "large", but the noun "number" does not lead to "numb".
      if (pos === 'a' && direct.length && !isAdjective) continue;
      want(base, pos);
    }
  }

  const bases = await Promise.all([...wanted].map(async ([base, poses]) => {
    const raw = (await reader.readRecord(base))?.entries.filter(([, pos]) => poses.has(pos)) ?? [];
    return sortBySpelling(toEntries(raw, 'inflection'), base);
  }));
  return [...direct, ...bases.flat()];
}

export function createDictionary(reader: PackReader) {
  async function lookup(input: string): Promise<LookupResult> {
    const word = cleanWord(input);
    const key = dictionaryKey(input);
    if (!word || !key) return { status: 'no-word', word: '' };
    try {
      // Reading the manifest first keeps "no entry" from hiding a missing pack.
      await reader.readManifest();
      if (key.length > maxKeyLength) return { status: 'no-entry', word, functionWord: false };

      const clitic = withoutClitic(key);
      const attempts: [key: string, via: Via][] = [
        [key, null],
        ...(clitic ? [[clitic.key, clitic.via] satisfies [string, Via]] : []),
        ...compoundSpellings(key).map((spelling): [string, Via] => [spelling, 'spelling']),
      ];
      for (const [candidate, via] of attempts) {
        const entries = await entriesFor(reader, candidate, word, via);
        if (entries.length) {
          return { status: 'found', word, entries, functionWord: isFunctionWord(candidate) };
        }
      }
      return { status: 'no-entry', word, functionWord: isFunctionWord(clitic?.key ?? key) };
    } catch (error) {
      if (error instanceof PackMissingError) return { status: 'pack-missing', word, reason: error.reason };
      if (error instanceof PackDamagedError) return { status: 'pack-damaged', word, file: error.file };
      throw error;
    }
  }

  async function credits(): Promise<PackCredits | null> {
    try {
      const { title, version, attribution, changes, licence } = await reader.readManifest();
      return {
        title, version, attribution, changes,
        licenceName: licence.name,
        licenceUrl: `${reader.baseUrl}${licence.file.path}`,
      };
    } catch {
      return null;
    }
  }

  return { lookup, credits };
}
