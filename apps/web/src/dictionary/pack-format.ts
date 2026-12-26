import type { PartOfSpeech } from './normalise.ts';

export interface PackFile {
  path: string;
  bytes: number;
  sha256: string;
}

export interface PackShard extends PackFile {
  /** Smallest key in the shard. Shards are sorted, so this finds the right one. */
  first: string;
}

export interface PackManifest {
  id: string;
  language: string;
  version: string;
  title: string;
  attribution: string;
  changes: string;
  licence: { name: string; url: string; file: PackFile };
  shards: PackShard[];
}

export type RawExample = string | [text: string, source: string];
export type RawSense = [definition: string, examples: RawExample[], synonyms: string[]];
export type RawEntry = [headword: string, pos: PartOfSpeech, senses: RawSense[]];

export interface PackRecord {
  entries: RawEntry[];
  /** Base forms this key is an irregular form of. */
  bases: [key: string, pos: PartOfSpeech][];
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isPos = (value: unknown): value is PartOfSpeech => isText(value) && /^[nvar]$/.test(value);
const isTuple = (value: unknown, length: number): value is unknown[] =>
  Array.isArray(value) && value.length === length;

function isPackFile(value: unknown): value is PackFile {
  return isObject(value)
    && isText(value.path) && /^[\w-]+(\/[\w-]+)*\.\w+$/.test(value.path)
    && Number.isSafeInteger(value.bytes) && Number(value.bytes) > 0
    && isText(value.sha256) && /^[0-9a-f]{64}$/.test(value.sha256);
}

export function parseManifest(value: unknown): PackManifest | null {
  if (!isObject(value) || value.format !== 1) return null;
  const { id, language, version, title, attribution, changes, licence, shards } = value;
  if (![id, language, version, title, attribution, changes].every(isText)) return null;
  if (!isObject(licence) || !isText(licence.name) || !isText(licence.url) || !isPackFile(licence.file)) return null;
  if (!Array.isArray(shards) || !shards.length) return null;
  let previous = '';
  for (const shard of shards as unknown[]) {
    if (!isPackFile(shard) || !('first' in shard) || !isText(shard.first) || shard.first <= previous) return null;
    previous = shard.first;
  }
  return value as unknown as PackManifest;
}

function isExample(value: unknown): value is RawExample {
  return isText(value) || (isTuple(value, 2) && value.every(isText));
}

function isSense(value: unknown): value is RawSense {
  return isTuple(value, 3)
    && isText(value[0])
    && Array.isArray(value[1]) && value[1].every(isExample)
    && Array.isArray(value[2]) && value[2].every(isText);
}

function isEntry(value: unknown): value is RawEntry {
  return isTuple(value, 3) && isText(value[0]) && isPos(value[1])
    && Array.isArray(value[2]) && value[2].every(isSense);
}

function isBase(value: unknown): value is [string, PartOfSpeech] {
  return isTuple(value, 2) && isText(value[0]) && isPos(value[1]);
}

function recordStart(key: string) {
  return `\n${JSON.stringify(key)}\t`;
}

export function isShardText(text: string, first: string) {
  return text.startsWith(recordStart(first));
}

/**
 * Finds one record without parsing the other thousands in the shard. Undefined
 * means the key is absent, null means its record is malformed.
 */
export function findRecord(text: string, key: string): PackRecord | null | undefined {
  const marker = recordStart(key);
  const start = text.indexOf(marker);
  if (start < 0) return undefined;
  const end = text.indexOf('\n', start + 1);
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start + marker.length, end < 0 ? undefined : end));
  } catch {
    return null;
  }
  if (!isObject(value)) return null;
  const { e: entries = [], f: bases = [] } = value;
  if (!Array.isArray(entries) || !entries.every(isEntry)) return null;
  if (!Array.isArray(bases) || !bases.every(isBase)) return null;
  return { entries, bases };
}
