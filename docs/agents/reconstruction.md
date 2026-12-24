# Reconstruction agent

**Role:** `reconstruction`
**Status:** Extraction, reconstruction, the coverage ledger, five new fixtures and their ground truth work in Node. In Chromium, `novel`, `two-column`, `rotated-crop`, `academic` and `mixed-scan` gave the same revision as in Node in five of five loads.
**Scope:** M1 reconstruction, partial T03. Decision in [ADR 0005](../adr/0005-hybrid-reconstruction.md).

## Interfaces

All code is in `apps/web/src/document/`.

- `loadReflowDocument(pdf, signal, onPage?)` reads every page and returns a `ReflowDocument`. A page that fails becomes a page region with warnings. Cancelling rejects with the signal's reason.
- `extractSourcePage(page, signal)` returns one `SourcePage`. It stops at 20,000 runs or 400,000 characters per page and adds `text-truncated`.
- `reconstruct(pages)` is pure. To add OCR, extract the pages, merge the recognized runs into them, then call it once with all pages. `loadReflowDocument` itself does not run OCR.

`reconstruct` drops `ocr-required` from a page once that page has OCR runs. It adds `low-confidence-ocr` below a mean confidence of 60. Block IDs such as `p3-b2` are stable only within one `revisionId`, which changes with any input change or when `engineVersion` is raised.

Three PDF.js behaviours are easy to miss.

- Font metrics arrive only with the first text chunk that uses the font, and chunk boundaries depend on timing. Extraction keeps the metrics across chunks. Before that fix, 2 of 12 test runs gave slightly different boxes, and so a different revision, for the same file. After it, 20 of 20 runs passed.
- A font's name and bold flag are published only after the browser has loaded the font, which can be later than the operators that use it. Extraction waits up to five seconds. If a font never loads, headings that differ only in weight may be missed.
- Text that is not upright on the unrotated page is split into words, because reconstruction must recover its direction from geometry.

## Measurements

Run `REPORT=1 pnpm exec vitest run apps/web/src/document --silent=false` for the full table. Character error rate (CER) is edit distance over the expected prose. Block order is the longest common sequence of exactly matching blocks. Type accuracy covers only blocks whose text matched. Region coverage is the share of the drawn box inside the engine's region, and is zero if any contained text is missing.

| Fixture | CER | Block order | Type accuracy | Region coverage |
| --- | --- | --- | --- | --- |
| `single-column.pdf` | 0 | 100% | 100% | none expected |
| `academic.pdf` | 0 | 100% | 67% | 99.6% |
| `novel.pdf` | 0.010% | 98.2% | 100% | none expected |
| `two-column.pdf` | 0 | 100% | 100% | 100% |
| `rotated-crop.pdf` | 0 | 100% | 100% | 100% |
| `password.pdf`, with password | 0 | 100% | 100% | none expected |
| `mixed-scan.pdf` | 0 | 100% | 100% | 100% |
| `clean-scan.pdf`, `noisy-scan.pdf`, `rotated-scan.pdf` | no text expected | 100% | no text | 100% as a page picture |
| `novel.pdf` as simulated OCR words | 0.010% | 98.2% | 100% | none expected |
| `two-column.pdf` as simulated OCR words | 0.026% | 93.9% | 82% | 98.4% |

The simulated rows split digital lines into perfectly spelled words with tight boxes and line heights that vary by a few percent. They test layout only and say nothing about real recognition.

These numbers are optimistic. The rules were developed against these fixtures. Three further documents printed by Chromium exposed five defects, all fixed: short column edges, block quotations, drop capitals, drawn bullets, and close paragraph spacing. Those documents were inspected by eye and are not in the repository.

Each of the 112 authored hyphenation points was tested as a line end. 92 rejoined and 20 kept a visible hyphen (18%). None of the 16 authored compounds was destroyed, nor any in a separate list of 71 in `reconstruct.test.ts`.

Timings on the development PC in Node: about 26 ms per novel page for extraction, and 2.1 s to reconstruct 1,000 repeated novel pages. A synthetic page with 20,000 scattered runs took 3.8 s. Reconstruction is synchronous, so a large book will block the main thread unless it moves to a worker. Memory was not measured.

## Failed and unproven cases

- `novel.pdf` keeps “harbour-master” where the author wrote one word. That is its whole error.
- Headings printed exactly like body text stay paragraphs, as in `academic.pdf`. OCR text has no bold, so small bold headings are missed there too.
- Code blocks become one paragraph per line and lose their indentation.
- Headers and page numbers are found only when they repeat. A single-page document keeps its page number as text.
- Column gutters narrower than about one letter height can merge.
- Right-to-left lines are kept and ordered within the line, but columns are still read left to right. The page gets `uncertain-order`.
- A single sideways line that is one word long cannot show its direction, so the page falls back to a picture.
- A page-sized image with fewer than 40 digital words over it is shown as a page picture.
- Annotations and form fields are not extracted and raise no warning.
- No commercially typeset book, LaTeX paper, tagged PDF, or real scan with its OCR output has been measured.
- There is no `tests/reconstruction.spec.ts`. The late font and split metrics cases are covered with a simulated page in `extract-page.test.ts`.

## Contract requests

1. Add an optional `rotation` to `SourcePage`. Direction is now inferred, and a page with a single sideways word is unresolvable.
2. Consider a place in `PageCoverage` for ignored drawing. The ledger counts text runs only, so dropped rules and frames leave no trace.

## Resume

Measure real documents first: a LaTeX paper, a published novel, and a scanned book with output from the `ocr-quality` engine. Add a synthetic fixture for each defect. The offline dictionary could then replace the word lists in `text.ts` for hyphens.
