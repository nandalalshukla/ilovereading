# 0009. Ship Open English WordNet as a local, verified pack

**Status** Accepted for M1. Pack installation and repair remain in M7.

The reader needs English definitions without a network. [Open English WordNet 2026+](https://github.com/globalwordnet/english-wordnet/tree/2026-edition) may be redistributed under CC BY 4.0 and the WordNet License with credit to both teams. It is maintained and small enough to ship whole. [Asset licences](../ASSET_LICENSES.md) quotes the terms and compares Princeton WordNet and Wiktionary. The pack leaves out pronunciations, because their Wiktionary origin raises a share-alike question.

`scripts/dictionary-build.mjs` downloads the pinned release, checks its SHA-256 and writes 237 sorted shards of about 40 KB. Each record holds the full text of its senses, so most words need one or two files. Repeating shared definitions costs size (9.3 MB compressed) and saves a second level of lookups. Shards are gzip files named `.bin`, for the reason given in [ADR 0004](0004-offline-lab-cache.md).

The app bundle pins the manifest hash and the manifest pins every shard, so changed or mixed files count as damaged. Nothing is read from a file before its hash matches. Missing, damaged and no entry are separate results.

Irregular forms come from the dataset. Regular endings follow WordNet's published morphy rules, plus doubled consonants, and count only when the base is a real entry with that part of speech.

Before the pack is cached, a shard request tells the host which alphabetical slice of about 650 words was wanted. Sorted shards limit this to one or two slices per lookup, while a hashed layout would touch more. The product should install the whole pack during setup, in a fixed order, and enable lookup only afterwards. The lab does not enforce this yet.

WordNet has no grammar words such as "because". The panel says so. Filling that gap needs a second source or our own definitions, and is an owner decision.
