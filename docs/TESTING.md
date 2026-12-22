# Test and release acceptance
## Test pyramid and fixtures
Vitest unit for domain validators, coordinate transforms, normalization/layout/anchor mapping and reanchoring, progress/session math, OCR decisions, search, pack manifests, ZIP paths and schema. Integration browser tests for actual IndexedDB/OPFS and fallback, journal recovery, workers/PDF/OCR with real offline resources, service worker cache and update, backup round-trip, migrations and cross-tab operations. Playwright Chromium/Firefox/WebKit critical journeys; emulated mobile viewport plus real Chrome/Edge/Firefox/Safari and Android/iOS devices. WebKit automation is not a substitute for real Safari/iOS. Test production build and HTTPS staging, not only dev server.
Fixture corpus: generated public-domain/synthetic single-column novels (incl. ligatures, hyphenation, chapter/page numbers), multi-column papers with spanning headings, academic textbooks with tables/equations/vector diagrams/captions, image-only English scans (clean/noisy/rotated), mixed digital/scanned pages, Unicode/multiple scripts, repeated headings, empty/blank/sparse pages, long chapters/oversize figures, password-protected and broken PDFs, duplicate same bytes different filenames, same title different bytes, very large generated files/pages. Legal rights and expected outputs recorded in fixture manifest. Include adverse PDF/ZIP/media samples generated safely, corrupted/missing assets, old/future backup versions.
## Traceable acceptance scenarios
| Test | Requirements | Scenario / expected |
|---|---|---|
| T01 | P01,P11,P21 | Batch import digital PDFs offline, managed copies, duplicate detection, source immediately usable after validation, cancel/retry no orphan references. |
| T02 | P05–P07 | English scan offline with no CDN, OCR words/boxes, correct order on benchmark, low-confidence/complex region preserved; mixed pages OCR only needed regions. Forced OCR and missing packs actionable. |
| T03 | P02,P07 | Novel and text/diagram/table/equation textbook reconstruct; no silent omitted critical region; source view switch approximate position correct and explicit. |
| T04 | P08,P10 | Correct block text, undo, reindex, annotations reanchor verified or review; original unchanged and conflicting reprocess doesn't lose edits. |
| T05 | P09,P12,P18 | Resize, font/spacing change, spread/scroll, animate/cancel, touch select and flip, keyboard focus, persistent/auto-hide, reduced motion; stable locator. |
| T06 | P10 | Cross-mode annotations verified mapping, original quads survive rotation/zoom; create/edit/delete/note/bookmark, refresh, reload/resize; unresolved retains quote and note. |
| T07 | P11,P17 | Library grid/list, collection/tag operations, favorites/sort/filter/metadata, confirm delete and cleanup, title collisions remain separate. |
| T08 | P14 | Search book/library, partial index indicator, normalize Unicode, correction updates results; dictionary default/offline, unsupported lookups/missing pack. |
| T09 | P13 | All four scenes/audio offline, custom images/audio loop/mute, persistence/reset, unsupported format rejection, reduced-motion. |
| T10 | P15 | Session idle/hidden/suspend/multi-tab cases, date boundary, jump-to-end not false completion; resume, daily/history. |
| T11 | P16,P22 | Full ZIP export/restore identical canonical contents; merge duplicates/conflicts, replace explicit confirmation, invalid/oversized ZIP no damage, quota abort, export annotations readable, reminder/last export. |
| T12 | P05,P19,P23 | Guided offline install, cancel/retry/missing asset, fully offline close/reopen and navigate all routes, no network dependency. Update waits for jobs, migrations preserve data. |
| T13 | P04,P22 | Unsupported/private/quota cases safe fallback, storage estimates, failed write rollback/reconcile, process killed/reopen and cross-tab lease. |
| T14 | P03,P25 | Network interception: no book data transmitted; no analytics before consent/after revocation, reviewed feedback only, server unavailable core unaffected. |
| T15 | P17–P19,P26 | Responsive landing, all real screen paths, skippable animated accessible onboarding/replay, locale strings English, keyboard/screen reader. |
| T16 | P24,P28 | Production headers, asset integrity/cache versions, CI, smoke tests and security gates. |
| T17 | P27 | Architecture audit: engine/domain independent of platform storage/UI; no native builds/cloud sync required. |
## Performance targets (proposed targets already discussed, not achieved claims)
Document exact build, dataset, browser/version, hardware, viewport, network/cache state, warm/cold and repetitions; record p50/p95 where useful. Proposed reference desktop 8 GB integrated and 16 GB standard; Mac Apple Silicon, Android 4 GB and 6–8 GB, iPhone Safari/installed app, tablet portrait/landscape. Owner confirms actual minimum support versions/device reference at readiness gate.
| Benchmark | Target |
|---|---|
| Public landing LCP | <2.5 s, documented controlled network/mobile and field metric if consent/cohort available |
| Offline start / open previously imported book | <2 s reference desktop, separate mobile target measured and agreed |
| First source page of new ordinary digital PDF | <3 s representative file, measure copy/validation latency; large/scan separate |
| Flip animation | target 60 fps capable reference device, no unacceptable jank, lower-motion fallback |
| Cached default dictionary lookup | <200 ms |
| Indexed search ordinary library | <500 ms for agreed corpus/query; large libraries separate |
| Highlight and bookmark | immediate feedback, confirmed durable save, no loss after reopen |
| Large document | 250 MB and 1,000 pages benchmark (separately and combined where feasible), bounded memory; if unsupported on constrained device safe warning/fallback |
| OCR/reflow | benchmark digital vs clean/noisy scans & complexity; throughput, errors, peak memory, time to first usable chunk, no long UI freezes, checkpoint recovery |
| Offline | zero required network requests for installed core features (block network) |
Set documented fixture accuracy thresholds for simple digital text, mixed pages/OCR and layout at M1 from benchmark evidence and owner approval. Measure character/word error, ordering, figure/table coverage and false OCR; avoid misleading aggregate. Report quality warning and source fallback when uncertain. Do not invent performance results. Optimize and rerun; explicit exceptions require owner decision and user-visible scope.
## Security and reliability regression
Malformed PDF actions/links/text/corrupt assets; XSS escaping; unsafe media; malicious ZIP traversal, symlinks, duplicate/oversize entries, checksum mismatch, decompression cap; injected worker responses/schema validation; storage full during copying/reconstruction/restore/migration; interrupted DB/OPFS commits; concurrent tabs; version mismatch/rollback; offline update; privacy/consent; no cache leakage; no critical security findings. Include automated failure injection and manual Safari/iOS storage checks. Accessibility: contrast, keyboard, focus order, screen reader, mobile touch/selection, reduced-motion. Test all core journeys in both modes where relevant.
## Release evidence
CI green (lint, strict types, unit/integration, build, E2E), full browser/device matrix with evidence, performance results against targets, fixture quality report, backup restore and offline cold-start proof, dependency/license/security audit, privacy/feedback review, owner/friend UAT, no critical or known data loss defects, documented limitations and recovery. Track each Pxx to Txx and implementation milestone; any skipped test has explicit reason and blocks claimed scope until approved. Public beta is production-ready agreed functionality, not a waiver of reliability.
