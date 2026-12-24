# Reconstruction agent

**Role:** `reconstruction`
**Status:** Extraction, reconstruction, the coverage ledger, twelve fixtures and their ground truth work in Node. The silent losses found in the [M1 review](m1-review.md) (Q1–Q9, Q14, Q17–Q19, Q21) are fixed or reported, with the limits listed below. `engineVersion` is 2. With version 1, in Chromium, `novel`, `two-column`, `rotated-crop`, `academic` and `mixed-scan` gave the same revision as in Node in five of five loads. This was not repeated for version 2.
**Scope:** M1 reconstruction, partial T03. Decision in [ADR 0005](../adr/0005-hybrid-reconstruction.md).

## Interfaces

All code is in `apps/web/src/document/`.

- `loadReflowDocument(pdf, signal, onPage?, refine?)` reads every page and returns a `ReflowDocument`. A page that fails becomes a page region with warnings. Cancelling rejects with the signal's reason.
- `extractSourcePage(page, signal)` returns one `SourcePage`. It stops at 20,000 runs or 400,000 characters per page and adds `text-truncated`.
- `reconstruct(pages)` is pure. OCR is added per page through `refine`.

`reconstruct` drops `ocr-required` from a page once that page has OCR runs. It adds `low-confidence-ocr` below a mean confidence of 80. Block IDs such as `p3-b2` are stable only within one `revisionId`, which changes with any input change or when `engineVersion` is raised.

Five optional fields were added to the contract in `model.ts`.

| Field | Meaning |
| --- | --- |
| `TextRun.struck` | A line is drawn through exactly this text. |
| `TextRun.monospaced` | All letters of its font take the same room. |
| `GraphicRegion.hiddenText` | The digital text on this image cannot be seen, as in a scan with a text layer. |
| `GraphicRegion.mark` | A small drawing beside text. Equal numbers on a page look identical. |
| `SourcePage.unreadInk` | Places on a scan that no recognized word explains. Absent when nobody looked at the pixels. |

Where to look for each step

| File | Purpose |
| --- | --- |
| `read-operators.ts` | Replays the drawing operators and places shapes, images and glyphs |
| `line-marks.ts` | Strikes, bullets, tick boxes and icons in lines of text |
| `annotations.ts` | Whether something visible on the page is an annotation |
| `page-damage.ts`, `flate-check.ts` | Content that is cut off or cannot be decoded |
| `regions.ts` | Pictures, tables, fractions, scans and what is left out |
| `layout.ts` | Columns, and rows that are read across |
| `running.ts` | Headers, footers and page numbers |

Four PDF.js behaviours are easy to miss.

- Font metrics arrive only with the first text chunk that uses the font, and chunk boundaries depend on timing. Extraction keeps the metrics across chunks. Before that fix, 2 of 12 test runs gave slightly different boxes, and so a different revision, for the same file. After it, 20 of 20 runs passed.
- A font's name and bold flag are published only after the browser has loaded the font, which can be later than the operators that use it. Extraction waits up to five seconds. If a font never loads, headings that differ only in weight may be missed.
- A stream that cannot be decoded raises no error, not even with `stopAtErrors`. `extractPages` then writes it with length 0 and keeps its `/Filter`. A page that is blank on purpose has no such stream.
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
| `annotations.pdf`, `titles.pdf` | 0 | 100% | 100% | none expected |
| `damaged.pdf`, `photo-text.pdf`, `rows.pdf`, `marks.pdf`, `scan-drawing.pdf` | 0 | 100% | 100% | 100% |
| `clean-scan.pdf`, `noisy-scan.pdf`, `rotated-scan.pdf` | no text expected | 100% | no text | 100% as a page picture |
| `novel.pdf` as simulated OCR words | 0.010% | 98.2% | 100% | none expected |
| `two-column.pdf` as simulated OCR words | 0.026% | 93.9% | 82% | 98.4% |

The simulated rows split digital lines into perfectly spelled words with tight boxes and line heights that vary by a few percent. They test layout only and say nothing about real recognition.

These numbers are optimistic. The rules were developed against these fixtures. Three further documents printed by Chromium exposed five defects, all fixed: short column edges, block quotations, drop capitals, drawn bullets, and close paragraph spacing. Those documents were inspected by eye and are not in the repository. The seven fixtures in the last two digital rows were written for defects from the M1 review, so their perfect scores show only that those cases are covered.

The reviewer's own documents were compared before and after. Every clean one (novels with and without headers, a paper in two columns, a three-column newspaper, dialogue, footnotes, a sidebar) kept its text and order and has no warnings.

Each of the 112 authored hyphenation points was tested as a line end. 92 rejoined and 20 kept a visible hyphen (18%). None of the 16 authored compounds was destroyed, nor any in a separate list of 71 in `reconstruct.test.ts`.

Timings on the development PC in Node, on a warm run: about 2 ms per novel page for extraction, 2 ms for the damage check, and 0.7 s to reconstruct 1,000 repeated novel pages. Pages with embedded fonts took 6 to 14 ms. The first pass over a file takes about three times as long. The reviewer's page with 19,500 single letters took 0.4 s in Chromium. Reconstruction is synchronous, so a large book will block the main thread unless it moves to a worker. Memory was not measured.

## Failed and unproven cases

- `novel.pdf` keeps “harbour-master” where the author wrote one word. That is its whole error.
- Headings printed exactly like body text stay paragraphs, as in `academic.pdf`. OCR text has no bold, so small bold headings are missed there too.
- A code sample is one picture. In a document set mostly in a typewriter face, code is treated as prose.
- Headers and page numbers are found only when they repeat. A single-page document keeps its page number as text.
- Column gutters narrower than about one letter height can merge.
- Right-to-left lines are kept and ordered within the line, but columns are still read left to right. The page gets `uncertain-order`.
- A single sideways word is read when the page has a rotation entry. Without one the page is a picture.
- A page-sized image with only a few digital words over it is shown as a page picture. With prose over it, the picture is shown and the prose follows as text. A book with a background picture on every page therefore shows it on every page.
- Annotations and form entries are not extracted. The page has a warning.
- An icon, a fraction or a tick box in a sentence splits its paragraph. Above eight pictures between words on one page, they are left out with `graphics-omitted`.
- Two columns of short cells become a table picture, also when they are lists that should be read down.
- Raised, lowered and crossed-out text is found in digital text only. OCR cannot show it.
- A strike drawn as part of a larger path, or as a picture, is not found.
- Changed bytes that still decode to something, plain content without compression, and partly damaged pages in password-protected files are not recognized as damage. A producer that writes a blank page as an empty stream with a Flate filter is reported as damaged by mistake.
- After a page copy above 4 MB, only pages that look blank or raised a text error are checked for damage.
- Indic scripts, Khmer, Burmese, Tibetan and characters without a name in the font always raise `possible-garbled-text`, even when their text is right.
- A title in small type at the top of three pages is still taken for a header when its words repeat or its number rises with the pages.
- A page number that stands close to the text, or does not rise with the pages, is kept as text.
- Page numbers on scans that OCR misses appear as small pictures, unless they return on three pages.
- No commercially typeset book, LaTeX paper, tagged PDF, or real scan with its OCR output has been measured.
- There is no `tests/reconstruction.spec.ts`. The browser tests for scans with drawings and for form entries are in `tests/ocr-quality.spec.ts` and `tests/pdf-inspection.spec.ts`. The late font and split metrics cases are covered with a simulated page in `extract-page.test.ts`.

## Resume

Measure real documents first: a LaTeX paper, a published novel, and a scanned book with output from the `ocr-quality` engine. Add a synthetic fixture for each defect. The offline dictionary could then replace the word lists in `text.ts` for hyphens.
