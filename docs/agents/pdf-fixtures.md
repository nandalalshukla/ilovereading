# PDF fixture agent

**Role:** `pdf_fixtures`
**Status:** Clean, mixed, and blank synthetic cases generated and verified in Chromium.
**Scope:** M1 fixture support for P01, P05–P07, T02, and T03.

## Assignment

Maintain reproducible, original synthetic PDFs and their ground truth. Own `fixtures/generate.mjs`, `fixtures/README.md`, generated PDFs under `apps/web/public/fixtures/`, and this document. Keep production engine code, dependency metadata, and Playwright assertions with their respective owners. Send the fixture names, page structure, and exact expected phrases to the integration and validation agents before changing the contract.

## Checkpoint

- `clean-scan.pdf` has one raster-only page. `mixed-scan.pdf` has a digital-only page, a raster-only page, a mixed raster and digital page, and a blank page. The [fixture manifest](../../fixtures/README.md) records their exact text.
- The first raster used hand-drawn five-by-seven glyphs. Native Tesseract 5.5.0 recognized both lines at 144 DPI. The pinned Tesseract.js 7.0.0 and PDF.js Chromium run read `THE EIYEE IS CALM` and `THE BRIDGE IS CLERK`, respectively. That mismatch exposed glyph ambiguity and made the test a poor clean-print baseline.
- The replacement uses grayscale antialiased DejaVu Sans 2.37. Only the rendered image is checked in. Its source phrases and optional Pillow generation command are in [the fixture manifest](../../fixtures/README.md). The Node generator reads this small raster as an input. The page 3 digital heading remains above a disjoint raster block without hidden transcription.
- `node fixtures/generate.mjs` regenerated all four PDFs byte-for-byte. `pdfinfo` reported the expected one and four pages for the new scans. `pdftotext -layout` found only the two expected digital lines across the mixed document and an empty text layer in the clean scan.
- A direct probe of the pinned Tesseract.js 7.0.0 and English model recognized both phrases exactly from the replacement PDF rendered by `pdftoppm -r 144 -png apps/web/public/fixtures/clean-scan.pdf .cache/ocr-fixture-check/clean`. The probe used the app OCR module against the raster image. The Chromium production tests matched both phrases exactly for the standalone scan and the raster-only page in the mixed document. See [the validation handoff](ocr-validation.md) for integrated evidence and commands.
- `node node_modules/eslint/bin/eslint.js fixtures/generate.mjs` passed.

## Resume

For the same assignment, open this file and the fixture manifest, run the generator, and compare generated files with the tracked versions. Investigate a mismatch before committing binaries. Keep these clean samples stable for regression tests. The next fixture can add rotated or noisy synthetic English with documented ground truth to measure OCR accuracy and fallback. Coordinate the viewport, expected text, and any tolerated recognition differences with the validation agent.
