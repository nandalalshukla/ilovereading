# Team lead assignment: M1 OCR integration

Integrate page inspection, English OCR and evidence against P05–P07 / T02. Own `pdf-page.tsx`, `pdf-inspector.tsx`, `page-ocr.tsx`, `ocr-selection.ts` and its unit tests in `apps/web/src/`, plus shared status, decision records, and Git integration.

## Interfaces and decisions

- OCR engine exports `recognizeEnglish(canvas, signal, onProgress?)` from `english-ocr.ts`. The input is the rendered source canvas. Word bounds are in its pixel space. The engine owns the worker and asset paths.
- PDF.js text-layer output and the presence of image operators decide whether to auto-run. A textless raster page runs automatically. A page with detectable digital text and raster remains available for user-triggered OCR, with separate output to avoid silently merging or duplicating text. Blank pages skip the automatic pass.
- The page view owns the OCR job lifetime. Navigation or cancellation aborts the job. A 45-second lab timeout and retry protect interaction when assets or the worker fail. The 1600-pixel preview remains the OCR input until an independent quality and memory experiment sets a recognition resolution.
- Runtime assets are served by the app origin. A same-origin test with outside HTTP requests blocked does not establish cached offline startup or readiness.

## Verification and resume point

The current slice is integrated. Chromium read both clean scan lines exactly, kept digital text on the mixed-content page, skipped blank pages, and recovered after a blocked model fetch and user cancellation. The combined run is recorded in [STATUS.md](../STATUS.md).

To reproduce the combined checks, run from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium pnpm test:e2e
```

## Follow-up checkpoint

The lab now crops a single supported mixed-page raster region, shifts OCR word bounds back to source-preview pixels, and rerenders individual pages with manual counterclockwise rotation. Complex raster geometry still uses the manual whole-page OCR fallback. For this lab, preview pixels remain diagnostic and depend on render size and rotation.

The team lead also owns `apps/web/build/offline-bundle.ts`, `apps/web/build/offline-worker.js`, `apps/web/src/offline-setup.tsx`, and `tests/offline-lab.spec.ts`. Continue from the [engineering status](../STATUS.md) and [offline lab decision](../adr/0004-offline-lab-cache.md). Keep offline tests on the built output. Before broadening cache scope, check update behavior across tabs and verify that app-managed personal storage stays outside the cache manifest.

Next, compare digital and OCR bounds in a canonical PDF coordinate space, then collect mixed-page overlap and reading-order evidence. Keep the unsupported-layout source fallback. Update status and each affected handoff with verified results before publishing another phase.
