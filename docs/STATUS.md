# Engineering status

## M0 foundation

The pnpm workspace, strict TypeScript, lint, Vitest, Vite build and Playwright production smoke are in place. The lab at `/app` checks a dedicated worker round trip and write/read with cleanup in IndexedDB and OPFS. Secure context, Canvas 2D, WebAssembly and the service worker API are also checked. See [ADR 0001](adr/0001-browser-workspace.md) and the [fixture manifest](../fixtures/README.md).

### Evidence

Cloud Linux, Node 24.22.3, pnpm 11.25.0, Chromium 156.0.8078.79.

| Command | Observed result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Frozen workspace install passed |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Passed |
| `pnpm test` | 1 passed |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium pnpm test:e2e` | 1 passed against built output on loopback, with keyboard activation and a 360 px viewport |

GitHub Actions repeats the quality checks. Remote runner results and other browser/device results are pending.

## M1 feasibility in progress

Open `/app`, then choose a sample or select a local PDF. The inspector shows a source canvas, page navigation, the PDF text-layer order, and sample text origins. See [the fixture manifest](../fixtures/README.md) for the generated inputs and [ADR 0002](adr/0002-local-pdf-inspection.md) for the worker and limits.

Local lint, typecheck, unit tests (1), production build and Chromium browser tests (3 total) passed. The registry returned no known vulnerabilities during `pnpm audit --audit-level high`. The two PDF browser tests verified:

- A local two-page file renders, extracts the expected text, exposes the first run's coordinates, and navigates to its second page. The test blocks requests to external origins and observed none. Same-origin requests, including loading the PDF.js worker, are allowed in this test.
- An invalid file shows an error and the inspector recovers when the academic sample is selected. That sample shows equation text and the expected blue chart pixels in the canvas. Reading order and table structure are still unverified.

The 32 MiB laboratory cap is independent of the large-file target. Password entry, production PDF asset coverage, reflow, persistence, and other browser/device checks are pending. Throughput, memory and OCR accuracy benchmarks across document categories and devices remain open.

### English OCR slice

Automatic recognition handles raster-only pages in the lab. Digital-only pages keep their text layer and offer manual OCR. Pages with both text and raster images retain the digital layer and offer separate, whole-page OCR output. Blank pages skip automatic OCR. The source remains available when a job is cancelled or an asset is unavailable. [ADR 0003](adr/0003-local-english-ocr.md) records the worker, geometry, and classification decisions.

Local frozen install, lint, strict typecheck, 9 unit tests, production build, and 7 Chromium browser tests passed. Four browser cases exercised exact clean-scan recognition and word bounds, mixed and blank page classification with forced OCR, missing-model recovery, and cancellation during model download followed by retry. Requests outside the app origin and requests carrying upload data were blocked and recorded. All four cases observed zero such requests. Chromium used the local preview server for the worker, core and model.

The original block-glyph sample exposed repeatable character substitutions. A conventional print raster with the same ground truth passes the same exact check. Both outcomes are recorded in the [validation handoff](agents/ocr-validation.md). The successful print sample is one clean fixture, so its exact result is evidence for this path and this fixture.

[Agent handoffs](agents/README.md) record file ownership, fixture ground truth, build and browser commands, checkpoints and the next action for each assignment.

### Mixed pages and offline restart

The lab recognizes a bounded raster region automatically on the mixed fixture and keeps its digital heading separately. Its word placements are measured in the full source preview. The same browser check verified exact English text for the noisy fixture and the sideways fixture after a 90° manual rotation. The rotated case has no PDF rotation metadata. The region experiment accepts one supported, axis-aligned raster and gives complex pages a manual whole-page fallback. Text overlay deduplication and normalized PDF coordinates remain open.

The [offline lab cache](adr/0004-offline-lab-cache.md) preloads the production build and synthetic fixtures with integrity checks. Chromium reopened the lab in the same browser profile with the network disabled, attempted an uncached request that failed, then rendered and recognized a newly supplied scan file. A separate browser test verified repair after deleting the cached English model. These are lab-path checks. Full offline readiness, browser coverage, and production updates remain open.

Local frozen install, lint, strict typecheck, 29 unit tests, the production build, and 10 Chromium 156 tests passed. The registry audit found no known vulnerabilities. See [the validation handoff](agents/ocr-validation.md) for reproducible commands and scope.

## Requirement traceability

This table tracks full acceptance separately from the evidence above. All release acceptance scenarios remain pending.

| PRD IDs | Acceptance scenarios | Milestones | Evidence so far |
| --- | --- | --- | --- |
| P01, P11, P21 | T01, T07 | M1, M2, M5 | Local PDF picker and source render |
| P02, P06, P07 | T02, T03 | M1, M3, M4 | Local OCR with manual rotation and a bounded mixed-page region |
| P05, P19, P23 | T02, T12, T15 | M1, M6, M7 | Chromium lab restart offline and model cache repair |
| P08, P10 | T04, T06 | M1, M5 | Pending |
| P09, P12, P18 | T05, T15 | M1, M4 | Pending |
| P13, P14 | T08, T09 | M1, M6 | Pending |
| P15 | T10 | M5 | Pending |
| P16, P22 | T11, T13 | M2, M7 | Local storage smoke only |
| P03, P25 | T14 | M1, M8 | No external requests in local-picker browser check |
| P04 | T13 | M0, M1, M8 | Chromium smoke only |
| P17, P26 | T07, T15 | M5, M6 | Pending |
| P20, P24, P28 | T16 | M0, M1, M8 | Workspace and local quality checks |
| P27 | T17 | M1, M8 | Pending |

## Next work

Continue the [M1 spike checklist](IMPLEMENTATION_PLAN.md) with reading-order and source-coverage experiments, stable anchors through typography changes, flip/touch selection, storage checkpoint recovery, license candidates, and document-category performance. Expand the OCR corpus and measure errors before choosing quality thresholds. Record benchmark conditions and failed cases. The owner reviews the M1 results before M2.
