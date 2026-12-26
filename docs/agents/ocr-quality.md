# OCR quality handoff

**Assignment** `ocr-quality` builder for M1, P05–P07 and T02. Canonical OCR output, mixed-page merging and measured accuracy. The decision is [ADR 0006](../adr/0006-ocr-coordinates-and-thresholds.md).

## Interfaces

| File in `apps/web/src/` | Purpose |
| --- | --- |
| `ocr/recognize-page.ts` | `recognizeSourcePage(page, sourcePage, signal, options?)` returns the page with merged runs and updated warnings. `recognizeSourcePageWithReport` also returns the decision, dropped runs, confidence and error. |
| `ocr/plan-ocr.ts` | `planOcr(sourcePage, force)` decides whether to read and which area. |
| `ocr/canonical-words.ts` | `toCanonicalRuns(words, viewport)` and its inverse for boxes, `toRasterBox`. |
| `ocr/merge-runs.ts` | `mergeRuns(digital, ocr, trustedConfidence)` returns `runs`, `dropped` with reasons, and a verdict on the digital layer. |
| `ocr/prepare-raster.ts` | Measures grain and uneven paper, and cleans the raster. |
| `ocr/find-ink.ts` | `findUnreadInk(raster, { words, scans, dpi, noise })` finds drawings that no word explains, or returns null when it cannot tell. |
| `english-ocr.ts` | `recognizeEnglish` as before, now with a shared worker. |

Notes for the caller

- Call `recognizeSourcePage` for every page. It returns the page unchanged when no OCR is needed. It covers more cases than the `ocr-required` warning, for example a scanned half page beside plenty of digital text.
- Await one page at a time. Recognition is queued, but each call renders its raster first, up to 4 million pixels.
- A scan that yields no words keeps `ocr-required` and gains `low-confidence-ocr`.
- It rejects only when the signal aborts. Other failures return the original runs with `ocr-failed`.
- `options` also takes `quarterTurns`, `dpi` and `maxPixels`. Both `force` and a repeated call replace earlier OCR runs.
- Digital runs come first in `runs`, then OCR runs in Tesseract's order. Reading order is left to reconstruction.
- OCR `fontSize` is Tesseract's row height. On the book page it was 85–91% of the nominal type size.

Automatic OCR runs when a page has no usable digital text but has an image, when digital text looks garbled, or when an image of at least 10% of the page holds little digital text. These rules have unit tests but no measurement on real documents.

## Measurements

24 December 2026. Intel Core i7-8665U, 16 GB, Windows 10, headless Chromium 161.0.8219.4, production build of the harness, SIMD core. Other builders were using the machine, so times are indicative. Warm time is the median of three readings after the first. First-page time includes loading the model. Error rates ignore quote style, dash style and spacing, and count case.

| Category | dpi | CER | WER | Mean confidence | Warm s | First page s |
| --- | --- | --- | --- | --- | --- | --- |
| Clean book | 144 | 0.4% | 0.8% | 95.2 | 2.1 | 2.8 |
| | **200** | **0.2%** | **0.4%** | 95.6 | 2.0 | 2.9 |
| | 300 | 0.0% | 0.0% | 95.6 | 2.4 | 3.0 |
| Low resolution | 144 | 0.4% | 1.2% | 93.7 | 1.7 | 2.6 |
| | **200** | **0.4%** | **1.2%** | 94.7 | 1.9 | 2.9 |
| | 300 | 0.3% | 0.8% | 94.3 | 2.3 | 3.1 |
| Noisy, faded (cleaned) | 144 | 0.9% | 2.9% | 92.3 | 3.0 | 2.7 |
| | **200** | **0.2%** | **0.4%** | 94.0 | 2.3 | 3.1 |
| | 300 | 3.2% | 9.4% | 88.9 | 3.1 | 3.8 |
| Skewed 1.5° | 144 | 0.3% | 0.8% | 94.3 | 1.7 | 2.3 |
| | **200** | **0.2%** | **0.4%** | 94.5 | 1.7 | 2.5 |
| | 300 | 0.5% | 1.6% | 93.9 | 3.9 | 3.5 |
| Two columns | 144 | 0.0% | 0.0% | 94.1 | 2.6 | 4.1 |
| | **200** | **0.0%** | **0.0%** | 95.3 | 3.4 | 3.7 |
| | 300 | 0.0% | 0.0% | 95.4 | 3.6 | 6.6 |

Each category is one page, so differences of a few tenths of a percent are one or two characters.

**Without cleaning**, the noisy page had 96% CER at 144 dpi and 100% at 200 and 300 dpi. Pages with a simulated gutter shadow had 14–30% CER at shadow strengths of 0.6 to 0.9, and the two-column page had 24% at 0.4, mostly from missing words. The words that remained on shadowed pages averaged 94–95 confidence. With cleaning, shadowed pages stayed at or below 0.1% CER at strengths from 0.2 to 0.8.

**SIMD.** Three pages read four times each with both cores, alternating on a heavily loaded machine. The scalar core took 17–25 s per page and SIMD 4.5–9 s, with the same error rates and mean confidence. Relaxed SIMD was no faster. Scalar time on an idle machine was not measured.

### Does confidence predict errors?

Yes, for words that were read. This table covers 12,344 words from the 15 readings above and 48 degraded pages (scans at 50–100 dpi with four noise levels, and four shadow levels at 150 dpi).

| Word confidence | Words | Wrong |
| --- | --- | --- |
| 0–30 | 717 | 86.3% |
| 30–50 | 591 | 67.0% |
| 50–60 | 361 | 56.5% |
| 60–70 | 445 | 41.6% |
| 70–80 | 551 | 33.0% |
| 80–90 | 1,000 | 15.1% |
| 90–95 | 1,825 | 3.0% |
| 95–100 | 6,854 | 0.1% |

| Page mean below | Pages over 5% CER flagged | Pages at or under 2% CER flagged |
| --- | --- | --- |
| 60 | 20 of 28 | 0 of 31 |
| 70 | 24 of 28 | 0 of 31 |
| 75 | 25 of 28 | 0 of 31 |
| **80** | **28 of 28** | **0 of 31** |
| 85 | 28 of 28 | 0 of 31 |
| 90 | 28 of 28 | 2 of 31 |

The highest mean among bad pages was 76.7 and the lowest among good pages was 85.5. The threshold was chosen and tested on the same pages, so this is a fit and not a validation.

### Degraded pages at the limit

| Scan dpi | Noise σ | CER, book / two columns | Mean confidence |
| --- | --- | --- | --- |
| 50 | 0 | 13.5% / 14.3% | 62.5 / 56.4 |
| 60 | 0 | 4.4% / 5.3% | 81.0 / 75.6 |
| 70 | 0 | 2.8% / 1.8% | 87.2 / 85.5 |
| 85 | 0 | 0.4% / 0.5% | 93.4 / 92.4 |
| 85 | 15 | 0.7% / 0.9% | 90.5 / 87.6 |
| 100 | 15 | 0.3% / 0.5% | 94.0 / 91.5 |
| 100 | 30 | 2.0% / 7.8% | 87.2 / 74.2 |
| 100 | 45 | 28.0% / 79.9% | 57.2 / 41.3 |

## Proposed for owner approval

- Render at 200 dpi, at most 4 million pixels.
- Flag a page when its mean confidence is below 80.
- Fixture gate of 2% CER for each category at 200 dpi. `tests/ocr-quality.spec.ts` enforces it.

## Failed and open cases

- Confidence says nothing about text Tesseract never detected. Cleaning fixed the two causes found here. Others may exist. Ink outside the word boxes is now shown as a picture, which covers a missed line of ordinary size. On `noisy-faded.pdf` the page number was neither read nor shown, so small faint text can still be lost.
- Words below a confidence of 75 do not explain the ink under them (`wordsThatExplainInk`). A signature, ticked boxes and handwriting that OCR turned into noise are shown again. On a poor scan some printed words therefore appear twice, as text and in a picture.
- The ink check was tried on the six corpus files, five scan fixtures and the reviewer's synthetic scans. It found every drawing and reported nothing on pages of plain text, except a page number that OCR had missed. It takes about 15 ms per page, plus the 100 dpi rendering for scans with a text layer. No real scan was tested.
- Missed page numbers become small pictures, unless they return at the same height on three pages. Then they are left out and recorded.
- Scans near 50 dpi, or 100 dpi with heavy noise, are unusable. They were flagged. A page near 60 dpi can hold 4% errors without a flag.
- Upside-down pages, and pages turned so the text runs upwards, are read as nonsense and flagged. Text running downwards was read correctly. There is no automatic orientation.
- A hidden digital layer is detected only by disagreement with OCR. Automatic OCR skips a scan that already has a full, readable-looking text layer, so a wrong layer there needs `force` or a `possible-garbled-text` warning.
- Where a contradicted digital layer is replaced, digital runs that no OCR word overlaps are kept. A misplaced layer could leave a repeated line.
- White text on dark areas may be lost when a page is cleaned. Not tested.
- PDF.js draws using animation frames, so a hidden tab can pause a batch.
- Not measured. Real scans, other typefaces and sizes, tables, equations, phones, Firefox, Safari and worker memory.
- The Inspect view still reads its own preview canvas without cleaning or merging.

## Contract issues for the lead

- `SourcePage` has no place for dropped runs or the reason for `ocr-failed`. `PageCoverage` therefore counts merged runs only. `recognizeSourcePageWithReport` returns both until the contract has a field.
- OCR and reconstruction share one limit of 80, `lowOcrConfidence` in `document/model.ts`.

## Resume point

```sh
pnpm exec vitest run apps/web/src/ocr apps/web/src/ocr-region.test.ts apps/web/src/ocr-selection.test.ts
READER_OUT_DIR=dist-ocr pnpm build
READER_OUT_DIR=dist-ocr E2E_PORT=4176 pnpm test:e2e tests/ocr.spec.ts tests/ocr-quality.spec.ts
node fixtures/ocr/measure.ts
```

Start at `readRaster` in `recognize-page.ts` for accuracy and `planOcr` for the decision to read. Next, add openly licensed real scans to the corpus, recheck the threshold on them, and measure on a phone.
