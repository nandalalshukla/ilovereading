import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { createDictionary } from './lookup.ts';
import type { LookupResult } from './lookup.ts';
import { manifestSha256 } from './pack-pin.ts';
import { createPackReader } from './pack-reader.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sense = (definition: string) => [definition, [], []];

function tinyPack(shards: { first: string; data: Record<string, unknown> }[] = [
  { first: 'bad', data: { bad: { e: [['bad', 'a', [sense('not good')]]] } } },
  { first: 'mice', data: { mice: { f: [['mouse', 'n']] }, mouse: { e: [['mouse', 'n', [sense('a rodent')]]] } } },
  { first: 'tree', data: { tree: { e: [['tree', 'n', [sense('a woody plant')]]] } } },
]) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const entries = shards.map(({ first, data }, index) => {
    const bytes = new Uint8Array(gzipSync(
      Object.entries(data).map(([key, record]) => `\n${JSON.stringify(key)}\t${JSON.stringify(record)}`).join(''),
    ));
    const path = `shards/${index}.bin`;
    files.set(path, bytes);
    return { first, path, bytes: bytes.length, sha256: sha256(bytes) };
  });
  const manifest = new TextEncoder().encode(JSON.stringify({
    format: 1, id: 'test', language: 'en', version: '1', title: 'Test', attribution: 'Nobody', changes: 'None',
    licence: { name: 'Test', url: 'https://example.test/', file: { path: 'LICENSE.txt', bytes: 1, sha256: '0'.repeat(64) } },
    shards: entries,
  }));
  files.set('manifest.json', manifest);
  return { files, manifestSha256: sha256(manifest) };
}

function open({ files, manifestSha256: pin }: ReturnType<typeof tinyPack>, maxShards = 8) {
  const fetchFile = vi.fn<typeof fetch>(async (url) => {
    const bytes = files.get(String(url).replace('/pack/', ''));
    return bytes ? new Response(bytes) : new Response('Not found', { status: 404 });
  });
  const reader = createPackReader({ baseUrl: '/pack/', manifestSha256: pin, fetchFile, maxShards });
  return { fetchFile, ...createDictionary(reader) };
}

describe('pack states', () => {
  it('finds a word and separates a word that has no entry', async () => {
    const { lookup } = open(tinyPack());
    expect(await lookup('Tree')).toMatchObject({
      status: 'found',
      entries: [{ headword: 'tree', baseOf: null, groups: [{ partOfSpeech: 'noun' }] }],
    });
    expect(await lookup('trxe')).toEqual({ status: 'no-entry', word: 'trxe', functionWord: false });
    expect(await lookup('because')).toEqual({ status: 'no-entry', word: 'because', functionWord: true });
    for (const input of ['?!', '😀', '\u200b']) expect(await lookup(input)).toEqual({ status: 'no-word', word: '' });
  });

  it('reports a missing manifest, a missing shard and an unreachable host', async () => {
    const pack = tinyPack();
    pack.files.delete('shards/2.bin');
    const { lookup, fetchFile } = open(pack);
    expect(await lookup('tree')).toEqual({ status: 'pack-missing', word: 'tree', reason: 'not-found' });
    expect(await lookup('bad')).toMatchObject({ status: 'found' });

    fetchFile.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await lookup('tree')).toMatchObject({ status: 'pack-missing', reason: 'unreachable' });

    pack.files.delete('manifest.json');
    expect(await open(pack).lookup('trxe')).toMatchObject({ status: 'pack-missing', reason: 'not-found' });
  });

  it('treats an HTML page in place of a file as missing', async () => {
    const { lookup, fetchFile } = open(tinyPack());
    fetchFile.mockResolvedValueOnce(new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    expect(await lookup('tree')).toMatchObject({ status: 'pack-missing', reason: 'not-found' });
  });

  it('rejects changed bytes and recovers once the file is repaired', async () => {
    const pack = tinyPack();
    const good = pack.files.get('shards/2.bin');
    if (!good) throw new Error('Missing test shard');
    const changed = good.slice();
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    pack.files.set('shards/2.bin', changed);
    const { lookup } = open(pack);
    expect(await lookup('tree')).toEqual({ status: 'pack-damaged', word: 'tree', file: 'shards/2.bin' });
    pack.files.set('shards/2.bin', good);
    expect(await lookup('tree')).toMatchObject({ status: 'found' });
  });

  it('rejects a manifest that is not the one the app was built with', async () => {
    const pack = tinyPack();
    expect(await open({ ...pack, manifestSha256: '0'.repeat(64) }).lookup('tree'))
      .toEqual({ status: 'pack-damaged', word: 'tree', file: 'manifest.json' });
  });

  it('rejects records of the wrong shape even when the hash matches', async () => {
    const { lookup } = open(tinyPack([
      { first: 'bad', data: { bad: { e: [['bad', 'x', []]] }, good: { e: 'text' } } },
      { first: 'tree', data: { trees: 'does not start with its first key' } },
    ]));
    for (const word of ['bad', 'good', 'tree']) {
      expect(await lookup(word)).toMatchObject({ status: 'pack-damaged' });
    }
  });
});

it('asks for a fresh copy after a damaged one, past any cache', async () => {
  const pack = tinyPack();
  const intact = pack.files.get('shards/2.bin')!;
  pack.files.set('shards/2.bin', new Uint8Array([1, 2, 3]));
  const { lookup, fetchFile } = open(pack);
  expect(await lookup('tree')).toMatchObject({ status: 'pack-damaged' });
  pack.files.set('shards/2.bin', intact);
  expect(await lookup('tree')).toMatchObject({ status: 'found' });
  expect(fetchFile.mock.calls.filter(([url]) => url === '/pack/shards/2.bin').map(([, init]) => init?.cache))
    .toEqual(['default', 'reload']);
});

describe('shard cache', () => {
  it('shares one request and drops the least recently used shard', async () => {
    const { lookup, fetchFile } = open(tinyPack(), 2);
    const shardRequests = () => fetchFile.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith('.bin'));

    await Promise.all([lookup('tree'), lookup('tree')]);
    expect(shardRequests()).toEqual(['/pack/shards/2.bin']);
    await lookup('bad');
    await lookup('tree');
    await lookup('mouse'); // Evicts "bad", because "tree" was used more recently.
    await lookup('tree');
    expect(shardRequests()).toHaveLength(3);
    await lookup('bad');
    expect(shardRequests()).toHaveLength(4);
  });
});

describe('the shipped pack', () => {
  const packDir = new URL('../../public/dictionary/en/', import.meta.url);
  const { lookup } = createDictionary(createPackReader({
    baseUrl: packDir.href,
    manifestSha256,
    fetchFile: async (url) => new Response(await readFile(new URL(String(url)))),
  }));
  const headwords = (result: LookupResult) =>
    result.status === 'found' ? result.entries.map(({ headword, baseOf }) => `${headword}:${baseOf ?? 'direct'}`) : [result.status];

  it.each(Object.entries({
    ran: 'run', running: 'run', went: 'go', was: 'be', better: 'good', worst: 'bad', children: 'child', mice: 'mouse',
    leaves: 'leaf', geese: 'goose', books: 'book', boxes: 'box', stories: 'story', heroes: 'hero', buses: 'bus',
    knives: 'knife', women: 'woman', glasses: 'glass', stopped: 'stop', tried: 'try', hoping: 'hope', written: 'write',
    thought: 'think', brought: 'bring', lying: 'lie', dying: 'die', bigger: 'big', happiest: 'happy', larger: 'large',
    said: 'say', saw: 'see', left: 'leave', whispered: 'whisper', carries: 'carry', watches: 'watch', begun: 'begin',
  }))('leads from %s to %s', async (word, base) => {
    expect(headwords(await lookup(word))).toContain(`${base}:inflection`);
  });

  it.each([
    ['dog’s', 'dog:possessive'],
    ['dogs’', 'dog:inflection'],
    ['children’s', 'child:inflection'],
    ['don’t', 'do:contraction'],
    ['tea-cup', 'teacup:spelling'],
    ['ice-cream', 'ice cream:spelling'],
    ['o’clock', "o'clock:direct"],
    ['Café', 'cafe:direct'],
    ['because', 'no-entry'],
    ['number', 'number:direct'],
    ['his', 'no-entry'],
  ])('looks up %s', async (word, first) => {
    expect(headwords(await lookup(word))[0]).toBe(first);
  });

  it('does not read the noun number as the comparative of numb', async () => {
    expect(headwords(await lookup('number'))).not.toContain('numb:inflection');
  });

  it('puts the spelling as typed first', async () => {
    expect(headwords(await lookup('Polish'))[0]).toBe('Polish:direct');
    expect(headwords(await lookup('polish'))[0]).toBe('polish:direct');
  });

  it('shows only the parts of speech that the form belongs to', async () => {
    const result = await lookup('ran');
    expect(result.status === 'found' && result.entries.map(({ groups }) => groups.map((group) => group.partOfSpeech)))
      .toEqual([['verb']]);
  });

  it('marks a grammar word whose only entry is something else', async () => {
    expect(await lookup('he')).toMatchObject({ status: 'found', functionWord: true });
  });
});
