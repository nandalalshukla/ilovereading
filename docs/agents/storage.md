# Local storage handoff

**Assignment owner** `storage`. Lead integrates and publishes.

**Scope** M1 storage spike for P21: staged import, recovery, range reads and large-file measurements. The decision is in [ADR 0008](../adr/0008-staged-local-storage.md).

**Owned paths** `apps/web/src/storage/`, `tests/storage.spec.ts`, `scripts/large-pdf.mjs`, `scripts/large-pdf-measure.mjs`, this file and ADR 0008. The offline setup (`apps/web/src/offline-setup.tsx`, `apps/web/build/`, `tests/offline-lab.spec.ts`) is described in [ADR 0004](../adr/0004-offline-lab-cache.md).

## Interfaces

- `openStoredPdf(id, { onReadError?, onBytesRead? })` in `open-stored-pdf.ts` returns `Promise<StoredPdf>`, an object with `promise` (the document) and `close()`. It is asynchronous because PDF.js needs the file size before it starts, and the size lives in storage. Each opened file has its own PDF.js worker, and `close()` terminates that worker after one second if PDF.js has not finished cleaning up. PDF.js cannot interrupt a worker that is searching a damaged file. A unit test compares its security options with `openPdf`. The worker handling is in `owned-pdf.ts`, which the reader and the inspector use too.
- `onReadError` fires when the file stops being readable while open. Close it then. PDF.js would leave later requests for the same bytes waiting.
- `FileStore` in `file-store.ts` is the port: `stage`, `commit`, `read`, `stat`, `remove`, `list`. `stores.ts` maps each kind to its adapter.
- `journal.ts` owns the `reader-library` database: `imports` (staged, verified), `books` (committed) and `pages` (one text result per page). `checkpointPage(bookId, fileId, pageIndex, page)` saves a page and moves the resume point in one transaction. It refuses with `replaced` when a repair has changed the file. `damagedPages` counts pages whose text may be incomplete. `problem` on a book remembers why PDF.js could not open it, so its row explains it after a reload too.
- `importPdf` and `checkStoredBook` in `storage-jobs.ts` run in a worker. `processBook` in `process-pages.ts` extracts text with `extractText` from `pdf-source.ts` and asks `DamageCheck` from `document/page-damage.ts` about each page.
- Counting pages is separate from the import. `startCounting` and `stopCounting` in `activity.ts` run it per book, so other imports go on meanwhile. It can be stopped at any time and gives up after 30 seconds.
- Adding a PDF that is already stored reads the stored copy back in full. An intact copy stays and the new one is dropped. A damaged or missing one is replaced by the new copy, and the panel says "Repaired the stored copy of …". Text extracted from the old copy is deleted.
- `recoverStorage` in `recover.ts` settles interrupted work. The panel calls it when it opens. An app that opens elsewhere must call it too.
- Failures are `StorageError` with a `code`, for example `quota`, `missing`, `damaged`, `busy`, `slow` or `password`. The sentence people read comes from `explain(code, name)` in `errors.ts`.
- `displayName` in `apps/web/src/file-name.ts` makes a file name safe to show. The stored name is not changed.

## Measurements

These figures are from before page counting got its own worker and duplicates were read back. They were not measured again. Adding a duplicate now also takes the time of one "Read back and verify".

2026-12-24, Windows 10 Pro 19045, Intel Core i7-8665U, 16 GB RAM, Playwright headless Chromium 161.0.8219.4, new persistent profile per file. Median of three runs with the range in brackets. Other builders were using the machine, at about 23% CPU before each run.

| | 1,000 pages, 2.9 MB | 250 MB, 50 pages | 252 MB, 1,000 pages |
| --- | --- | --- | --- |
| Whole import, s | 0.37 (0.31–0.38) | 5.5 (4.7–6.3) | 5.3 (4.2–5.7) |
| Copy and hash, MB/s | not meaningful | 84 (82–112) | 101 (85–116) |
| Read back and verify, s | 0.02 (0.02–0.03) | 1.6 (1.6–2.3) | 1.8 (1.7–1.9) |
| Open to first page, s | 0.27 (0.27–0.51) | 0.84 (0.83–0.85) | 0.85 (0.34–0.97) |
| Page jump, median of 20, ms | 87 (85–103) | 136 (133–142) | 241 (240–255) |
| Slowest jump in any run, ms | 143 | 455 | 547 |
| Extract all text, s | 5.4 (4.9–5.4) | 2.9 (2.8–4.6) | 16.6 (14.1–19.7) |

Peak renderer process memory in MiB, highest of the three runs, as resident / private. Private memory includes reserved pages that were never touched.

| | 1,000 pages | 250 MB | Combined |
| --- | --- | --- | --- |
| Idle panel | 113 / 37 | 112 / 37 | 112 / 37 |
| Copy and verify | 122 / 48 | 207 / 135 | 209 / 136 |
| Counting pages after the copy | 126 / 57 | 207 / 300 | 209 / 298 |
| First page | 150 / 70 | 187 / 334 | 160 / 315 |
| 20 page jumps | 181 / 84 | 338 / 418 | 237 / 359 |
| Extract all text | 298 / 207 | 308 / 387 | 365 / 451 |

The page's own JavaScript heap stayed at or below 9 MiB, except 23 MiB after extracting the 1,000-page file. Worker heaps are not in that figure but are in the process totals.

What the numbers mean:

- Importing and opening never bring the whole file into resident memory in Chromium. Private memory does rise by about the file size as soon as PDF.js opens it, because PDF.js allocates a buffer of that length. The "bounded memory" goal is met for resident memory and missed for reserved memory.
- Resident memory grows with every new page viewed and can approach the file size in a long session. Only extraction releases it, by reopening. In one run each on the combined file, reopening lowered the resident peak from 508 to 302 MiB.
- PDF.js also reads a page's images when asked for its text, about 265 KB per page in the combined file. That is why its extraction takes three times as long.
- Hashing is the slowest step. An earlier run at about 80% CPU load took 18 s to import the 250 MB file and had one 5.1 s page jump.

Hashing 134 MB in 4 MiB pieces, two runs, under load: `hash-wasm` 60–62 MB/s in Chromium and 72–74 in Firefox, `@noble/hashes` 41–47 and 38–40. Web Crypto reached 108–118 and 73–76 but needs the whole file in memory.

## Other browsers

| | Firefox 162.0.1 | Playwright WebKit 27.2 on Windows |
| --- | --- | --- |
| Private files with synchronous handles | Works | Not supported by this build, falls back to IndexedDB |
| Storage suite as it was then | 23 of 25. The two quota cases need a Chromium-only test control | See below |
| 250 MB import, first page, median jump | 12.5 s, 1.6 s, 340 ms | 28 s, 5.2 s, 487 ms |
| Combined import, first page, median jump | 9.1 s, 1.5 s, 293 ms | No result, the page crashed |
| Extract 1,000 text pages | 13.8 s | 94 s |

These are single runs without memory figures, from before the fixes that followed the M1 review. The other browsers were not run again after them.

Playwright's WebKit is not Safari, so this says little about Apple devices. In that build:

- The IndexedDB contract, the fallback, resume after reload, the extraction lock, a live copy in another tab and the 360 px layout pass.
- The restart and two-tab tests complete the import, then fail where the test itself inspects private files. Most other cases fail for the same reason.
- The CSP cases fail under Playwright's request interception. With the header sent by a real server, import and rendering work with `wasm-unsafe-eval` and fail without it, as intended.
- **Open:** the page crashed in all five measurement runs on the combined file, at least once while jumping and at least once while extracting. Separate probes of 20 jumps and of 150 seconds of extraction did not crash. The cause is unknown. Process memory reached about 1 GB in those probes.

## Not proven

- Safari, iOS, Android, low-memory devices and headed browsers. No phone was tested.
- A tab that is still shutting down holds its lock for up to a few seconds on a busy machine. The Storage panel then leaves its partial copy alone, and removes it the next time it opens.
- Browsers without Web Locks. The two-minute rule has a unit test only.
- Power loss, a killed browser process, and eviction by the browser. The kill test closes the tab.
- A real full disk. The quota tests lower Chromium's quota.
- Other PDFs. The large files are synthetic, with uncompressed random images. Compressed scans will cost more to decode.
- Password entry. A protected PDF is stored and reported as not openable yet.
- The time limit for counting pages is a fixed 30 seconds. PDF.js needed about 2 seconds for 8 MB of noise and 21 seconds for 30 MB on this machine. A healthy large file on a very slow device could reach the limit. It stays stored and can be opened or counted again.
- An exact duplicate is recognized only after a full copy, so it needs free space for that copy.

## Verification and resume point

Results on 2026-12-24:

```sh
pnpm exec vitest run apps/web/src/storage                                   # 20 passed
pnpm exec eslint apps/web/src/storage tests/storage.spec.ts scripts         # clean
pnpm typecheck                                                              # clean
READER_OUT_DIR=dist-storage pnpm build                                      # built
READER_OUT_DIR=dist-storage E2E_PORT=4177 pnpm test:e2e tests/storage.spec.ts  # 38 passed
```

Vite 8 allows one preview server per project, so two builders cannot run `test:e2e` at the same moment even on different ports. The second one stops with "Found another Vite preview process". Retry when the other run ends.

To repeat the measurements, serve a production build and pass its address. The script creates missing files in `.cache/large-pdf/`. Delete that folder afterwards, it holds about 500 MB.

```sh
node scripts/large-pdf-measure.mjs http://127.0.0.1:4177 chromium
```

Next steps for M2, in order: find the WebKit crash on a real Mac, give the reader a reopen limit like the one in `process-pages.ts`, then measure on a mid-range phone.
