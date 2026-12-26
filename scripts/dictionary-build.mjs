/* global AbortSignal, Buffer, console, fetch, process, URL */
// Builds the offline English dictionary pack from a pinned Open English WordNet
// release. Run `node scripts/dictionary-build.mjs`, or add --check to compare the
// pack on disk with a fresh build and change nothing.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync, inflateRawSync } from 'node:zlib';
import { dictionaryKey } from '../apps/web/src/dictionary/normalise.ts';

const tag = '2026-edition';
const project = 'https://github.com/globalwordnet/english-wordnet';
const sources = {
  archive: {
    file: 'english-wordnet-2026-plus-json.zip',
    url: `${project}/releases/download/${tag}/english-wordnet-2026-plus-json.zip`,
    sha256: '28c4e69e6efa1754a4cf38e48520548cdd70a67371dbe82d83f9df0a9b5feae5',
  },
  licence: {
    file: 'oewn-2026-LICENSE.md',
    url: `https://raw.githubusercontent.com/globalwordnet/english-wordnet/${tag}/LICENSE.md`,
    sha256: '672cc8b5663e8dc74c4b07a9dcf477193853575b119908fd3dc0aeeb60a9dbbb',
  },
  wordnetLicence: {
    file: 'oewn-2026-WNDB_License.txt',
    url: `https://raw.githubusercontent.com/globalwordnet/english-wordnet/${tag}/WNDB_License.txt`,
    sha256: '88104f5168235f4d74eda694e9970a30554fa517acfc2b223cc213436c0375c7',
  },
};

const cacheDir = new URL('../.cache/dictionary/', import.meta.url);
const packDir = new URL('../apps/web/public/dictionary/en/', import.meta.url);
const pinFile = new URL('../apps/web/src/dictionary/pack-pin.ts', import.meta.url);
const targetShardBytes = 128 * 1024;
const maxEntryBytes = 64 * 1024 * 1024;
const maxSynonyms = 8;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

async function download({ file, url, sha256: expected }) {
  const target = new URL(file, cacheDir);
  let bytes = await readFile(target).catch(() => null);
  if (!bytes || sha256(bytes) !== expected) {
    const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    const actual = sha256(bytes);
    if (actual !== expected) throw new Error(`${url} has SHA-256 ${actual}, expected ${expected}`);
    const partial = new URL(`${file}.partial`, cacheDir);
    await writeFile(partial, bytes);
    await rename(partial, target);
  }
  return bytes;
}

// Reads the archive in memory, so no name inside it ever becomes a file path.
function* zipEntries(zip) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error('The archive has no central directory.');
  let at = zip.readUInt32LE(end + 16);
  for (let count = zip.readUInt16LE(end + 10); count > 0; count -= 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('The central directory is damaged.');
    const method = zip.readUInt16LE(at + 10);
    const packedSize = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (!/^src\/yaml\/[\w.-]+\.json$/.test(name)) continue;
    if (size > maxEntryBytes || ![0, 8].includes(method)) throw new Error(`Unexpected archive entry ${name}`);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(start, start + packedSize);
    const data = method === 8 ? inflateRawSync(packed, { maxOutputLength: maxEntryBytes }) : packed;
    if (data.length !== size) throw new Error(`${name} has the wrong size`);
    yield { name: name.slice('src/yaml/'.length), data: JSON.parse(data.toString('utf8')) };
  }
}

function readWordNet(zip) {
  const words = new Map();
  const synsets = new Map();
  for (const { name, data } of zipEntries(zip)) {
    if (name === 'frames.json') continue;
    const target = name.startsWith('entries-') ? words : synsets;
    for (const [id, value] of Object.entries(data)) {
      if (target.has(id)) throw new Error(`Duplicate id ${id}`);
      target.set(id, value);
    }
  }
  return { words, synsets };
}

function example(value) {
  if (typeof value === 'string') return value;
  return value.source ? [value.text, value.source] : value.text;
}

// Record: { e: [[headword, pos, [[definition, examples, synonyms], ...]], ...],
//           f: [[base key, pos], ...] }. The browser side is in pack-format.ts.
function buildRecords({ words, synsets }) {
  const records = new Map();
  const record = (key) => {
    let value = records.get(key);
    if (!value) records.set(key, value = {});
    return value;
  };
  const counts = { headwords: 0, senses: 0, irregularForms: 0 };

  for (const headword of [...words.keys()].sort(compare)) {
    const key = dictionaryKey(headword);
    if (!key) throw new Error(`No key for ${headword}`);
    counts.headwords += 1;
    const byPos = new Map();
    // "n-1" and "n-2" are homographs of one spelling, such as bass.
    for (const [label, { form = [], sense }] of Object.entries(words.get(headword)).sort(([a], [b]) => compare(a, b))) {
      const pos = label === 's' ? 'a' : label[0];
      if (!'nvar'.includes(pos)) throw new Error(`Unknown part of speech ${label} in ${headword}`);
      const senses = byPos.get(pos) ?? [];
      byPos.set(pos, senses);
      for (const { synset: id } of sense) {
        const synset = synsets.get(id);
        if (!synset) throw new Error(`Missing synset ${id} in ${headword}`);
        const synonyms = [...new Set(synset.members)].filter((member) => member !== headword);
        senses.push([
          synset.definition.join('; '),
          (synset.example ?? []).map(example),
          synonyms.slice(0, maxSynonyms),
        ]);
        counts.senses += 1;
      }
      for (const inflected of form) {
        const formKey = dictionaryKey(inflected);
        const forms = record(formKey).f ??= [];
        if (formKey === key || forms.some(([base, basePos]) => base === key && basePos === pos)) continue;
        forms.push([key, pos]);
        counts.irregularForms += 1;
      }
    }
    for (const pos of 'nvar') {
      const senses = byPos.get(pos);
      if (senses) (record(key).e ??= []).push([headword, pos, senses]);
    }
  }
  return { records, counts };
}

function gzip(bytes) {
  const packed = gzipSync(bytes, { level: 9 });
  packed[9] = 255; // zlib writes the build machine's operating system here.
  return packed;
}

function buildShards(records) {
  const shards = [];
  let lines = [];
  let size = 0;
  let first = '';
  const flush = () => {
    if (!lines.length) return;
    const raw = Buffer.from(lines.join(''));
    const bytes = gzip(raw);
    const hash = sha256(bytes);
    const index = String(shards.length).padStart(3, '0');
    shards.push({
      bytes,
      // The content hash in the name keeps an old HTTP cache entry from matching a new manifest.
      entry: { first, path: `shards/${index}-${hash.slice(0, 8)}.bin`, bytes: bytes.length, rawBytes: raw.length, sha256: hash },
    });
    lines = [];
    size = 0;
  };
  for (const key of [...records.keys()].sort(compare)) {
    const value = records.get(key);
    if (value.f && !value.f.length) delete value.f;
    if (!value.e && !value.f) continue;
    // JSON never holds a raw line break or tab, so the reader can find a record by its key.
    const line = `\n${JSON.stringify(key)}\t${JSON.stringify(value)}`;
    if (!lines.length) first = key;
    lines.push(line);
    size += Buffer.byteLength(line);
    if (size >= targetShardBytes) flush();
  }
  flush();
  return shards;
}

async function buildPack() {
  await mkdir(cacheDir, { recursive: true });
  const [archive, licence, wordnetLicence] = await Promise.all([
    download(sources.archive), download(sources.licence), download(sources.wordnetLicence),
  ]);
  const { records, counts } = buildRecords(readWordNet(archive));
  const shards = buildShards(records);
  const lf = (bytes) => bytes.toString('utf8').replace(/\r\n/g, '\n');
  const licenceText = Buffer.from(
    `${lf(licence).trimEnd()}\n\n\n${'='.repeat(71)}\n\nWNDB_License.txt\n\n${lf(wordnetLicence)}`,
  );
  const manifest = Buffer.from(`${JSON.stringify({
    format: 1,
    id: 'oewn-2026-plus-en',
    language: 'en',
    version: '2026.1',
    title: 'Open English WordNet 2026+',
    source: { project, release: tag, url: sources.archive.url, sha256: sources.archive.sha256 },
    licence: {
      name: 'CC BY 4.0 and the WordNet License',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      file: { path: 'LICENSE.txt', bytes: licenceText.length, sha256: sha256(licenceText) },
    },
    attribution: 'Open English WordNet 2026 (en-word.net), copyright 2019-present the Open English WordNet Team, '
      + 'licensed under CC BY 4.0. Derived from WordNet 3.1, copyright 2011 by Princeton University.',
    changes: 'Regrouped by word and compressed. Pronunciations, relations and identifiers are left out, '
      + `and each sense lists at most ${maxSynonyms} synonyms.`,
    counts: { keys: records.size, ...counts },
    shards: shards.map(({ entry }) => entry),
  }, null, 1)}\n`);
  const files = new Map([
    ['manifest.json', manifest],
    ['LICENSE.txt', licenceText],
    ...shards.map(({ entry, bytes }) => [entry.path, bytes]),
  ]);
  const pin = '// Generated by scripts/dictionary-build.mjs.\n'
    + `export const manifestSha256 = '${sha256(manifest)}';\n`;
  return { files, pin, shards, counts };
}

const { files, pin, shards, counts } = await buildPack();
if (process.argv.includes('--check')) {
  const onDisk = (await readdir(packDir, { recursive: true, withFileTypes: true })).filter((item) => item.isFile());
  if (onDisk.length !== files.size) throw new Error(`Expected ${files.size} files, found ${onDisk.length}`);
  for (const [path, bytes] of files) {
    if (!bytes.equals(await readFile(new URL(path, packDir)))) throw new Error(`${path} differs from a fresh build`);
  }
  if (await readFile(pinFile, 'utf8') !== pin) throw new Error('pack-pin.ts differs from a fresh build');
} else {
  await rm(packDir, { recursive: true, force: true });
  await mkdir(new URL('shards/', packDir), { recursive: true });
  for (const [path, bytes] of files) await writeFile(new URL(path, packDir), bytes);
  await writeFile(pinFile, pin);
}
const total = (pick) => shards.reduce((sum, { entry }) => sum + pick(entry), 0);
console.log(JSON.stringify({
  mode: process.argv.includes('--check') ? 'checked' : 'written',
  directory: fileURLToPath(packDir),
  files: files.size,
  shards: shards.length,
  compressedBytes: total((entry) => entry.bytes),
  rawBytes: total((entry) => entry.rawBytes),
  largestShardBytes: Math.max(...shards.map(({ entry }) => entry.bytes)),
  ...counts,
}, null, 2));
