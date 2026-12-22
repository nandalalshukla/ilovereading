# PDF fixture agent

**Role:** `pdf_fixtures`
**Status:** Clean, mixed, and blank synthetic cases generated and verified. Browser OCR evidence belongs to the validation role.
**Scope:** M1 fixture support for P01, P05–P07, T02, and T03.

## Assignment

Maintain reproducible, original synthetic PDFs and their ground truth. Own `fixtures/generate.mjs`, `fixtures/README.md`, generated PDFs under `apps/web/public/fixtures/`, and this document. Keep production engine code, dependency metadata, and Playwright assertions with their respective owners. Send the fixture names, page structure, and exact expected phrases to the integration and validation agents before changing the contract.

## Checkpoint

- `clean-scan.pdf` has one raster-only page. `mixed-scan.pdf` has a digital-only page, a raster-only page, a mixed raster and digital page, and a blank page. The [fixture manifest](../../fixtures/README.md) records their exact text.
- The original bitmap glyphs, source phrases, and PDF image packing are in the Node generator. It uses built-in modules and requires no font download. The raster is a one-bit grayscale XObject. The page 3 digital heading sits above a disjoint raster block, with no hidden transcription.
- `node fixtures/generate.mjs` regenerated all four PDFs byte-for-byte. `pdfinfo` reported the expected one and four pages for the new scans. `pdftotext -layout` found only the two expected digital lines across the mixed document and an empty text layer in the clean scan.
- A 144 DPI image produced by `pdftoppm -r 144 -png apps/web/public/fixtures/clean-scan.pdf .cache/ocr-fixture-check/clean` was read with `tesseract .cache/ocr-fixture-check/clean-1.png stdout --psm 3`. Native Tesseract 5.5.0 matched both clean-scan lines exactly. This was a fixture quality check using the installed native model.
- `node node_modules/eslint/bin/eslint.js fixtures/generate.mjs` passed.

## Resume

For the same assignment, open this file and the fixture manifest, run the generator, and compare generated files with the tracked versions. Investigate a mismatch before committing binaries. Keep these clean samples stable for regression tests. The next fixture can add rotated or noisy synthetic English with documented ground truth to measure OCR accuracy and fallback. Coordinate the viewport, expected text, and any tolerated recognition differences with the validation agent.
