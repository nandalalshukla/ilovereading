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

For the next integration pass, start with the mixed-content page in `mixed-scan.pdf`. Investigate extracting a bounded raster region and mapping its OCR word boxes back to PDF page coordinates while preserving the digital heading. Measure noisy and rotated fixtures separately and keep an explicit source-preview fallback. Track cold-start offline verification alongside this work. Update status and each affected handoff when publishing a verified phase.
