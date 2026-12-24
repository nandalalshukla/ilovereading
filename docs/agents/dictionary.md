# Dictionary agent

**Role** `dictionary`
**Scope** M1 English lookup, pack integrity and licence inventory. Decision in [ADR 0009](../adr/0009-english-dictionary-pack.md), rights in [asset licences](../ASSET_LICENSES.md).
**Status** Lookup works in the production build. Offline use works in a patched copy of the build and needs the manifest change below.

## Interfaces

- `apps/web/src/dictionary/dictionary.ts` exports `lookup(word)` and `credits()`. Import from here.
- `LookupResult` has four states: `found`, `no-entry`, `pack-missing` (`not-found` or `unreachable`) and `pack-damaged` (with the file name). Only an unsupported browser, such as one without a secure context, makes `lookup` throw.
- `found.entries` lists headwords in order. `baseOf` is null for the word itself, otherwise `inflection`, `possessive`, `contraction` or `spelling`. An inflected form shows only the parts of speech it belongs to, so "ran" shows the verb "run".
- `functionWord` marks grammar words. "he" finds helium, and the panel says that the grammar word itself is not covered.
- `normalise.ts` makes the lookup keys. The build script imports the same file, so rebuild the pack after changing `dictionaryKey`.
- The reader keeps the 16 most recently used shards as text. That is about 2 MB of characters by calculation. Heap use was not measured.

## Pack

`apps/web/public/dictionary/en/` holds `manifest.json`, `LICENSE.txt` and 237 files in `shards/`. A shard is gzip text with one line per key: `"key"`, a tab, then `{ e: entries, f: base forms }`. `pack-format.ts` describes and checks the shape.

```sh
node scripts/dictionary-build.mjs          # download, verify and write the pack and pack-pin.ts
node scripts/dictionary-build.mjs --check  # compare the pack on disk with a fresh build
```

The archive is read in memory, so no name inside it becomes a path. Output is the same on repeated runs on this machine. Another Node or zlib version may compress differently and change the hashes. Use the pinned Node.

## For the lead

1. **Offline manifest.** Add every file under the build's `dictionary/` folder: `dictionary/en/manifest.json`, `dictionary/en/LICENSE.txt` and `dictionary/en/shards/*.bin`, 239 files and 9.3 MB. Read the folder at build time, because shard names contain hashes. The panel's own JS and CSS are already covered under `assets/`.
2. **Git line endings.** This checkout has `core.autocrlf=true`. Add `/apps/web/public/dictionary/** -text` to `.gitattributes` before committing. Otherwise a Windows checkout rewrites `manifest.json` and the app reports a damaged pack.
3. **Repair.** `checkCache` in `offline-worker.js` looks only for presence. A cached shard with wrong bytes shows as damaged in the panel, but "Prepare offline lab" does not replace it.
4. **Parallel browser tests.** Vite 8.4.5 allows one preview process per project. Two builders running `pnpm test:e2e` at once fail with `vite:command-lock`, even on different ports.

## Measurements

2026-12-24, Intel Core i7-8665U, 8 threads, 16 GB, Windows 10 build 19045, headless Chromium 161.0.8219.4, production build on loopback. Other builders were using the machine. Times run from submitting the form to the result being in the page, for 246 words, all found.

| Case | First lookup p50 / p95 / max | Same word again p50 / p95 / max |
| --- | --- | --- |
| Empty HTTP cache | 15.5 / 27.6 / 40.8 ms | 2.6 / 22.6 / 68.1 ms |
| Service worker cache, server stopped | 14.0 / 24.6 / 69.5 ms | 3.4 / 31.2 / 62.6 ms |
| Empty HTTP cache, CPU slowed 6 times | 97.6 / 176.1 / 645 ms | 30.5 / 61.4 / 342.7 ms |

The panel loads the manifest when it opens, so these times leave it out. Loopback has no network delay. Before the pack is cached, a real connection adds one or two round trips. The slowed run stands in for a weak device. No phone was tested.

```sh
node scripts/dictionary-measure.mjs http://127.0.0.1:4178      # needs a running preview
node scripts/dictionary-measure.mjs http://127.0.0.1:4178 6
node scripts/dictionary-coverage.mjs path/to/text.txt
```

| Size | Bytes |
| --- | --- |
| Shards, compressed | 9,285,851 |
| Shards, unpacked | 31,013,620 |
| Largest shard | 42,749 |

Coverage leaves out grammar words, which are about 43 to 45% of the running words in the novels. The rest is mostly names.

| Text | Running words found | Different words found |
| --- | --- | --- |
| Pride and Prejudice (Gutenberg 1342) | 96.8% | 97.2% |
| The Invisible Man (Gutenberg 5230) | 97.3% | 96.7% |
| First 3,000 of the `google-10000-english-usa` list, including 461 found only through a base form | 96.7% | 96.7% |

The texts stay in `.cache/` and are not in the repository.

## Evidence

97 unit tests and 9 Chromium tests passed, with lint, typecheck and build. The unit tests check 36 inflected forms against the shipped pack. The browser tests cover lookup, a missing pack and retry, an unreachable host, a forged shard, the exact requests made, keyboard use and a 360 px screen.

The offline row above came from a one-off copy of the build with the 239 files added to its worker manifest. The profile was prepared online, then the browser was closed, the server stopped and the browser reopened offline. There is no committed test for this until the manifest includes the pack.

## Failed or changed

- The first pack used 256 KB shards parsed as whole JSON files. With the CPU slowed 6 times it took 372.6 ms at p95, over the target. Smaller shards and parsing one record brought it to 176.1 ms. The later run also applied the slowdown after page load and used a plain static server, so the two runs are not strictly equal.
- Regular rules read the noun "number" as the comparative of "numb". Comparatives now apply to a word with its own entry only if it is also an adjective.
- "tête", old spellings such as "sperits" and many surnames have no entry.
- WordNet gives no order between parts of speech, so "better" lists its noun first.
- Firefox, WebKit, real phones and screen readers were not tested.

## Resume

Apply the four lead items, then add a test to `tests/dictionary.spec.ts` that prepares the lab, goes offline and looks up a word. Next, block lookup until the full pack is installed, as ADR 0009 proposes, and connect lookup to selected text in the reader.
