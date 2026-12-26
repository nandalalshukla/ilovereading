/* global console, process, Response, URL */
// Measures how much of a text the dictionary pack covers.
// Usage: node scripts/dictionary-coverage.mjs <text file>...
import { readFile } from 'node:fs/promises';
import { createDictionary } from '../apps/web/src/dictionary/lookup.ts';
import { manifestSha256 } from '../apps/web/src/dictionary/pack-pin.ts';
import { createPackReader } from '../apps/web/src/dictionary/pack-reader.ts';

const packDir = new URL('../apps/web/public/dictionary/en/', import.meta.url);
const { lookup } = createDictionary(createPackReader({
  baseUrl: packDir.href,
  manifestSha256,
  maxShards: 1000,
  fetchFile: async (url) => new Response(await readFile(new URL(url))),
}));

for (const file of process.argv.slice(2)) {
  const text = (await readFile(file, 'utf8')).replace(/\r/g, '')
    .replace(/^[\s\S]*?\*\*\* START OF[^\n]*\n|\*\*\* END OF[\s\S]*$/g, '');
  const counts = new Map();
  for (const [word] of text.matchAll(/\p{L}+(?:['’]\p{L}+)*/gu)) counts.set(word, (counts.get(word) ?? 0) + 1);

  const tokens = { total: 0, found: 0, viaBase: 0, functionWord: 0, missing: 0 };
  const types = { ...tokens };
  const missing = [];
  for (const [word, count] of [...counts].sort(([, a], [, b]) => b - a)) {
    const result = await lookup(word);
    if (!['found', 'no-entry'].includes(result.status)) throw new Error(`${word}: ${result.status}`);
    // A grammar word counts apart even when it matches a homograph, such as he (helium).
    const kind = result.functionWord ? 'functionWord' : result.status === 'found' ? 'found' : 'missing';
    const viaBase = kind === 'found' && result.entries.every(({ baseOf }) => baseOf);
    for (const [tally, amount] of [[tokens, count], [types, 1]]) {
      tally.total += amount;
      tally[kind] += amount;
      if (viaBase) tally.viaBase += amount;
    }
    if (kind === 'missing') missing.push(word);
  }
  const content = ({ total, functionWord, found }) => `${(100 * found / (total - functionWord)).toFixed(1)}%`;
  console.log(JSON.stringify({
    file, tokens, types,
    contentTokensFound: content(tokens), contentTypesFound: content(types),
    commonestMissing: missing.slice(0, 40).join(' '),
  }, null, 2));
}
