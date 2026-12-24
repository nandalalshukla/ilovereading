# Reconstruction agent

**Role:** `reconstruction`
**Status:** Extraction, reconstruction, the coverage ledger, 19 fixtures and their ground truth work in Node. The findings of both rounds of the [M1 review](m1-review.md) (Q1–Q9, Q14, Q17–Q19, Q21 and R1–R7, R9–R12, R16, R17) are fixed or reported on their page, with the limits listed below. `engineVersion` is 3. Whether Chromium and Node give the same revision was tested for version 1 only.
**Scope:** M1 reconstruction, partial T03. Decision in [ADR 0005](../adr/0005-hybrid-reconstruction.md).

## Interfaces

All code is in `apps/web/src/document/`.

- `loadReflowDocument(pdf, signal, onPage?, refine?)` reads every page and returns a `ReflowDocument`. A page that fails becomes a page region with warnings. Cancelling rejects with the signal's reason.
- `extractSourcePage(page, signal)` returns one `SourcePage`. It stops at 20,000 runs or 400,000 characters per page and adds `text-truncated`.
- `reconstruct(pages)` is pure. OCR is added per page through `refine`.

`reconstruct` drops `ocr-required` from a page once that page has OCR runs. It adds `low-confidence-ocr` below a mean confidence of 80. Block IDs such as `p3-b2` are stable only within one `revisionId`, which changes with any input change or when `engineVersion` is raised.

These optional fields were added to the contract in `model.ts`.

| Field | Meaning |
| --- | --- |
| `TextRun.struck` | A line is drawn through exactly this text. |
| `TextRun.monospaced` | All letters of its font take the same room. |
| `GraphicRegion.hiddenText` | The digital text on this image cannot be seen, as in a scan with a text layer. |
| `GraphicRegion.mark` | A small drawing beside text. Equal numbers on a page look identical. |
| `GraphicRegion.missing` | The file names a picture here that could not be decoded. |
| `GraphicRegion.parts` | Drawings on top of the frames and tints that make up most of this one. |
| `SourcePage.unreadInk` | Places on a scan that no recognized word explains. Absent when nobody looked at the pixels. |
| `SourcePage.entries` | Form entries, comments and stamps with their box, and their text when the file has it. |
| `TextBlock.inlineRegions` | Small pictures drawn inside the text, each before the UTF-16 offset `at`. The text of a fraction is in `extractedText`. |
| `RegionBlock.loss` | Marks where the text lacks something: a `picture` that cannot be shown, an `annotation`, or `content` after damage. |

Runs inside an inline picture count as `inRegions` in the ledger. The warning `damage-unchecked` means that nobody knows whether the page is complete.

Where to look for each step

| File | Purpose |
| --- | --- |
| `read-operators.ts` | Replays the drawing operators and places shapes, images and glyphs |
| `line-marks.ts` | Strikes, bullets, tick boxes and icons in lines of text |
| `annotations.ts`, `entries.ts` | Form entries and comments, and their place in reading order |
| `page-damage.ts`, `flate-check.ts` | Content that is cut off or cannot be decoded |
| `regions.ts` | Pictures, tables, fractions, scans and what is left out |
| `inline.ts` | Small pictures that stay in their line |
| `layout.ts`, `reading-order.ts` | Lines, areas and gutters |
| `facing.ts` | Whether two sides are read down, across, or shown as a picture |
| `paragraphs.ts` | Where a paragraph ends |
| `running.ts` | Headers, footers and page numbers |

Five PDF.js behaviours are easy to miss.

- Font metrics arrive only with the first text chunk that uses the font, and chunk boundaries depend on timing. Extraction keeps the metrics across chunks. Before that fix, 2 of 12 test runs gave slightly different boxes, and so a different revision, for the same file. After it, 20 of 20 runs passed.
- PDF.js 6 publishes font names only with `fontExtraProperties`. Until version 3 the app never knew the bold, formula or typewriter fonts of a book, although the tests in Node did not show it. On 280 test PDFs the setting changed three, all for the better, and cost no measurable time.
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
| `titles.pdf`, `marks.pdf`, `borrowed-fonts.pdf` | 0 | 100% | 100% | none expected |
| `annotations.pdf`, `damaged.pdf`, `photo-text.pdf`, `rows.pdf`, `scan-drawing.pdf`, `scan-formats.pdf` | 0 | 100% | 100% | 100% |
| `clean-scan.pdf`, `noisy-scan.pdf`, `rotated-scan.pdf` | no text expected | 100% | no text | 100% as a page picture |
| `novel.pdf` as simulated OCR words | 0.010% | 98.2% | 100% | none expected |
| `two-column.pdf` as simulated OCR words | 0.026% | 93.9% | 82% | 97.3% |

The simulated rows split digital lines into perfectly spelled words with tight boxes and line heights that vary by a few percent. They test layout only and say nothing about real recognition.

These numbers are optimistic. The rules were developed against these fixtures. Three further documents printed by Chromium exposed five defects, all fixed: short column edges, block quotations, drop capitals, drawn bullets, and close paragraph spacing. Those documents were inspected by eye and are not in the repository. The nine fixtures in the last two digital rows were written for defects from the M1 review, so their perfect scores show only that those cases are covered.

The reviewer's own documents were compared before and after. Every clean one (novels with and without headers, a paper in two columns, a three-column newspaper, dialogue, footnotes, a sidebar) kept its text and order and has no warnings.

### Random layouts

`random-layouts.ts` builds pages of 25 kinds from a seed, with varied gutters, sizes and line counts, and knows their right order. Every page must come out in that order, as a picture, or with a warning. The unit suite runs 12 seeds of each kind and also requires at least 98% of column prose to be correct as text. For a larger run use `LAYOUTS=600 pnpm exec vitest run random-layouts`.

This table has 400 seeds of each kind that were not used during development. "Picture" means a table picture without a warning. "Before" is the engine at `8c33261`.

| Kind | Text | Picture | Warned | Wrong | Before: text, picture, warned, wrong |
| --- | --- | --- | --- | --- | --- |
| One column | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Two columns | 400 | 0 | 0 | 0 | 398, 1, 0, 1 |
| Two columns, short paragraphs | 400 | 0 | 0 | 0 | 399, 0, 1, 0 |
| Three columns | 397 | 0 | 3 | 0 | 359, 7, 5, 29 |
| Three columns, short paragraphs | 398 | 0 | 2 | 0 | 364, 12, 9, 15 |
| Two articles | 396 | 0 | 4 | 0 | 0, 0, 0, 400 |
| Sidebar | 400 | 0 | 0 | 0 | 398, 2, 0, 0 |
| Questions down | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Questions across | 400 | 0 | 0 | 0 | 0, 0, 0, 400 |
| Questions and answers | 400 | 0 | 0 | 0 | 399, 0, 0, 1 |
| Answer choices | 400 | 0 | 0 | 0 | 77, 0, 99, 224 |
| Short items down | 399 | 0 | 0 | 1 | 396, 0, 4, 0 |
| Index | 398 | 0 | 0 | 2 | 379, 0, 14, 7 |
| Glossary | 398 | 0 | 2 | 0 | 11, 0, 388, 1 |
| CV | 400 | 0 | 0 | 0 | 5, 0, 79, 316 |
| Weekly plan | 400 | 0 | 0 | 0 | 15, 0, 384, 1 |
| Clauses in two languages | 397 | 0 | 3 | 0 | 0, 0, 0, 400 |
| Verses in two languages | 397 | 0 | 3 | 0 | 362, 0, 2, 36 |
| Phrase book | 88 | 217 | 95 | 0 | 0, 0, 0, 400 |
| Form | 396 | 0 | 4 | 0 | 0, 0, 388, 12 |
| Invoice | 1 | 386 | 12 | 1 | 0, 221, 179, 0 |
| Three cells | 0 | 390 | 10 | 0 | 0, 0, 217, 183 |
| Pros and cons | 385 | 1 | 14 | 0 | 396, 0, 3, 1 |
| Recipe | 397 | 0 | 3 | 0 | 389, 0, 8, 3 |
| Dialogue | 400 | 0 | 0 | 0 | 0, 0, 398, 2 |
| **All 10,000** | **8,847** | **994** | **155** | **4** | **5,147, 243, 2,178, 2,432** |

The first 100 seeds of each kind, given to the engine as OCR words with slightly uneven boxes, gave 2,154 as text, 224 pictures, 112 warned and 10 wrong. Before it was 1,289, 56, 558 and 597. Here some of the seeds were looked at during development. The wrong ones are five parallel verses and one each of three columns, CV, clauses, index and three cells.

The generator and the rules have the same author, so real documents will do worse.

About 125 rules were removed or reversed one at a time, and the unit suite was run against each change. Every rule that the review named fails a test when it is gone. Six others do not: a second check for scattered pages, a limit that only saves time, three limits that send unusual tables and loose rows to a picture, and the check that throws when the ledger does not add up, because it never fires.

### Hyphens and time

Each of the 112 authored hyphenation points was tested as a line end. 92 rejoined and 20 kept a visible hyphen (18%). None of the 16 authored compounds was destroyed, nor any in a separate list of 71 in `reconstruct.test.ts`.

Median times in milliseconds on the development PC in Node, five runs each, alternating with the engine at `8c33261`, while other work used the machine:

| Document | Extraction | Damage check | Reconstruction | Before: extraction, reconstruction |
| --- | --- | --- | --- | --- |
| Book, 309 pages | 7,164 | 241 | 1,061 | 6,302, 416 |
| 200 pages that share a 3.6 MB logo | 2,034 | 1,301 | 392 | 1,275, 202 |
| Novel, 35 pages | 642 | 45 | 132 | 427, 70 |

The engine at `8c33261` had no damage check. Version 3 costs 6 to 10 ms more per page, mostly for reading every drawing operator and form entry. The version between them needed 28 s for the damage check of the 200 pages in the review. Reconstruction is synchronous, so a large book will block the main thread unless it moves to a worker. Memory was measured for large scans only, see [ADR 0002](../adr/0002-local-pdf-inspection.md).

## Failed and unproven cases

- `novel.pdf` keeps “harbour-master” where the author wrote one word. That is its whole error.
- Headings printed exactly like body text stay paragraphs, as in `academic.pdf`. OCR text has no bold, so small bold headings are missed there too.
- A code sample is one picture. In a document set mostly in a typewriter face, code is treated as prose.
- Headers and page numbers are found only when they repeat. A single-page document keeps its page number as text.
- Column gutters narrower than about one letter height can merge.
- A wrong order without a warning is still possible, at about 1 in 2,500 random digital pages and 1 in 250 random OCR pages. In digital text the cause is a chance line of wide gaps in justified lines, which looks like a gutter.
- Two columns in doubt become a picture even when a person would see at once how to read them.
- Every page with right-to-left text gets `uncertain-order`. Brackets and Arabic letters come out right, but paragraphs can be split.
- Korean lines are joined without a space unless the words show that one belongs there, so a space can be missing.
- A single sideways word is read when the page has a rotation entry. Without one the page is a picture.
- A page-sized image with only a few digital words over it is shown as a page picture. With prose over it, the picture is shown and the prose follows as text. A book with a background picture on every page therefore shows it on every page.
- Annotations and form entries are shown as pictures at their place and not extracted as text. The page has a warning.
- Above 60 small pictures between words on one page, they are left out with `graphics-omitted`.
- Text that a black box covers in the PDF is extracted like any other text.
- Ticks in a font that names no characters, such as an embedded Wingdings without a character map, are read as letters.
- Raised, lowered and crossed-out text is found in digital text only. OCR cannot show it.
- A strike drawn as part of a larger path, or as a picture, is not found.
- Changed bytes that still decode to something, plain content without compression, a cut JBIG2 or fax picture, and a cut compressed picture above 2 MB are not recognized as damage. Password-protected files cannot be checked, and every page of them says so. A producer that writes a blank page as an empty stream with a Flate filter is reported as damaged by mistake.
- Indic scripts, Khmer, Burmese, Tibetan and characters without a name in the font always raise `possible-garbled-text`, even when their text is right.
- A title in small type at the top of three pages is still taken for a header when its words repeat or its number rises with the pages. The removed line is quoted in `excluded`.
- A page number that stands close to the text, or does not rise with the pages, is kept as text.
- Page numbers on scans that OCR misses appear as small pictures, unless they return on three pages.
- No commercially typeset book, LaTeX paper, tagged PDF, or real scan with its OCR output has been measured.
- `tests/reconstruction.spec.ts` reads JPEG 2000, JBIG2, 600-dpi scans and borrowed fonts in the browser under a strict content policy. The browser tests for scans with drawings and for form entries are in `tests/ocr-quality.spec.ts` and `tests/pdf-inspection.spec.ts`. The late font and split metrics cases are covered with a simulated page in `extract-page.test.ts`.

## Resume

Measure real documents first: a LaTeX paper, a published novel, and a scanned book with output from the `ocr-quality` engine. Add a synthetic fixture for each defect. The offline dictionary could then replace the word lists in `text.ts` for hyphens.
