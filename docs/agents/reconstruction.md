# Reconstruction agent

**Role:** `reconstruction`
**Status:** Extraction, reconstruction, the coverage ledger, 19 fixtures and their ground truth work in Node. The findings of the first two rounds of the [M1 review](m1-review.md) (Q1–Q9, Q14, Q17–Q19, Q21 and R1–R7, R9–R12, R16, R17) are fixed or reported on their page, with the limits listed below. The findings of the third round on real documents (S1–S15) are fixed, except that a poor hidden text layer is reported and not read again. Of the fourth round, T1–T3 and T5–T8 are fixed and T4 is partly fixed, all judged by the builder. T9 belongs to [reflow](reflow.md), and T10–T12 are open. Of the fifth round, V1–V4 are fixed: the symbol font of TeX is read by code where the file gives no names, a slash without a width is joined to the sign after it, drawn soft hyphens that PDF.js leaves out are put back as hyphens, and a sentence that goes on after a root is cut at the end of its bar. V5–V7 are open. `engineVersion` is 6. Whether Chromium and Node give the same revision was tested for version 1 only.
**Scope:** M1 reconstruction, partial T03. Decision in [ADR 0005](../adr/0005-hybrid-reconstruction.md).

## Interfaces

All code is in `apps/web/src/document/`.

- `loadReflowDocument(pdf, signal, onPage?, refine?)` reads every page and returns a `ReflowDocument`. A page that fails becomes a page region with warnings. Cancelling rejects with the signal's reason.
- `extractSourcePage(page, signal)` returns one `SourcePage`. It stops at 20,000 runs or 400,000 characters per page and adds `text-truncated`.
- `reconstruct(pages)` is pure. OCR is added per page through `refine`. A page that cannot be put together, or whose ledger does not add up, is shown as a picture with `prose-in-picture`. It never costs the reader the other pages.

`reconstruct` drops `ocr-required` from a page once that page has OCR runs. It adds `low-confidence-ocr` below a mean confidence of 80 for the page or 72 for one block of text. A block below 50 is shown as a picture. Block IDs such as `p3-b2` are stable only within one `revisionId`, which changes with any input change or when `engineVersion` is raised.

These optional fields were added to the contract in `model.ts`.

| Field | Meaning |
| --- | --- |
| `TextRun.struck` | A line is drawn through exactly this text. |
| `TextRun.angle` | The direction of the text on the page, when it is not upright. |
| `TextRun.monospaced` | All letters of its font take the same room. |
| `TextRun.unsure` | The file names a character that its font or its shape contradicts. The line is shown as a picture. |
| `SourcePage.unseen` | Text of the file that the page does not show. It never reaches a sentence. |
| `GraphicRegion.hiddenText` | The digital text on this image cannot be seen, as in a scan with a text layer. |
| `GraphicRegion.mark` | A small drawing beside text. Equal numbers on a page look identical. |
| `GraphicRegion.missing` | The file names a picture here that could not be decoded. |
| `GraphicRegion.parts` | Drawings on top of the frames and tints that make up most of this one. |
| `SourcePage.unreadInk` | Places on a scan that no recognized word explains. Absent when nobody looked at the pixels. |
| `SourcePage.entries` | Form entries, comments and stamps with their box, and their text when the file has it. |
| `TextBlock.inlineRegions` | Small pictures drawn inside the text, each before the UTF-16 offset `at`. The text of a fraction is in `extractedText`. |
| `RegionBlock.loss` | Marks where the text lacks something: a `picture` that cannot be shown, an `annotation`, or `content` after damage. |

Runs inside an inline picture count as `inRegions` in the ledger. Unseen text is listed in `excluded` with the reason `not-visible` and counts in `totalRuns`. The warning `prose-in-picture` means that a picture holds much running text, which cannot be reflowed. The warning `damage-unchecked` means that nobody knows whether the page is complete.

Where to look for each step

| File | Purpose |
| --- | --- |
| `read-operators.ts` | Replays the drawing operators and places shapes, images and glyphs |
| `line-marks.ts` | Strikes, bullets, tick boxes and icons in lines of text |
| `match-glyphs.ts` | Which glyph drew each character of the text |
| `glyph-names.ts` | Wrong character names in symbol fonts |
| `drawn-text.ts` | Text the page does not show, accents and bars over letters |
| `annotations.ts`, `entries.ts` | Form entries and comments, and their place in reading order |
| `page-damage.ts`, `flate-check.ts` | Content that is cut off or cannot be decoded |
| `regions.ts` | Pictures, tables, fractions, scans and what is left out |
| `figures.ts` | Captions, legends and labels, and which drawings belong to one figure |
| `inline.ts` | Small pictures that stay in their line |
| `layout.ts`, `reading-order.ts` | Lines, areas and gutters |
| `definitions.ts` | Terms that stand in the margin of their meaning |
| `scanned-text.ts` | Passages of a scan that are better seen than read |
| `facing.ts` | Whether two sides are read down, across, or shown as a picture |
| `paragraphs.ts` | Where a paragraph ends |
| `running.ts` | Headers, footers, page numbers, line numbers and stamps in the margin |

`real-conditions.test.ts` has one or more small pages for each finding of the third review, with text written for the tests. `whole-passages.test.ts`, `glyph-names.test.ts` and `drawn-text.test.ts` do the same for the fourth. `test-pages.ts` has the helpers.

### Rules added for the fourth review

- **Character names.** The two symbol fonts of the American Mathematical Society (MSAM, MSBM) are read by code. In other fonts a sign such as "/" or "=" is compared with the outline the browser draws. A sign that contradicts its shape is replaced only when font, code and shape agree on another one. Otherwise its line becomes a picture. Node cannot measure outlines, so a part of this works in the browser only.
- **Unseen text.** Text outside the active clip is unseen, and so is invisible text, unless an image lies under it. The hidden words of a scan therefore stay.
- **Accents and bars.** An accent or a thin rule over one letter becomes a combining mark on it. A mark over no letter or over several sets `uncertain`, and the page is reported. An underline is not a bar.
- **Lists of terms.** A term joins its meaning only when at least three pairs stand level, or leader dots lead across. Where columns are already read in a certain order the rule is stricter. Areas in separate drawn frames are always read one after the other.
- **Algorithms.** A title such as "Algorithm 1" between three rules of the same width makes one picture. Two of them side by side make two.
- **Formulas.** Rows of tall brackets and roots join the formula they belong to. A formula between two parts of a sentence stays at its place, and nothing is joined across it.
- **Code.** Typewriter text is prose only when the document as a whole is set in it. Otherwise it is a region, and `extractedText` keeps the line breaks.
- **Scans.** When a picture cuts into lines of a scanned page, or at least two words and 6% of a passage hold signs that no word has, the whole passage is shown as a picture. Next to such a passage one damaged word is enough. The small type of a caption does not count as a cut line. The page gets `prose-in-picture` when a picture holds sentences in body size.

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

`random-layouts.ts` builds pages of 35 kinds from a seed, with varied gutters, sizes and line counts, and knows their right order. Every page must come out in that order, as a picture, or with a warning. The unit suite runs 12 seeds of each kind and also requires at least 98% of the prose kinds to be correct as text. For a larger run use `LAYOUTS=600 pnpm exec vitest run random-layouts`.

This table has 400 seeds of each kind. "Picture" means a picture without a warning. "Before" is version 3. The last ten kinds were added for the third review. Version 5 changed three kinds against version 4: glossary (398, 2, 0, 0), invoice (2, 189, 208, 1) and three cells (0, 5, 395, 0).

| Kind | Text | Picture | Warned | Wrong | Before: text, picture, warned, wrong |
| --- | --- | --- | --- | --- | --- |
| One column | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Two columns | 399 | 0 | 1 | 0 | 399, 0, 1, 0 |
| Two columns, short paragraphs | 400 | 0 | 0 | 0 | 398, 0, 2, 0 |
| Three columns | 399 | 0 | 1 | 0 | 399, 0, 1, 0 |
| Three columns, short paragraphs | 398 | 0 | 2 | 0 | 399, 0, 1, 0 |
| Two articles | 400 | 0 | 0 | 0 | 399, 0, 1, 0 |
| Sidebar | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Questions down | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Questions across | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Questions and answers | 399 | 0 | 1 | 0 | 396, 0, 4, 0 |
| Answer choices | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Short items down | 399 | 0 | 0 | 1 | 399, 0, 0, 1 |
| Index | 387 | 5 | 8 | 0 | 398, 0, 0, 2 |
| Glossary | 400 | 0 | 0 | 0 | 398, 0, 2, 0 |
| CV | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Weekly plan | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Clauses in two languages | 397 | 0 | 3 | 0 | 397, 0, 3, 0 |
| Verses in two languages | 400 | 0 | 0 | 0 | 396, 0, 4, 0 |
| Phrase book | 76 | 311 | 11 | 2 | 76, 225, 94, 5 |
| Form | 399 | 1 | 0 | 0 | 399, 0, 1, 0 |
| Invoice | 2 | 192 | 205 | 1 | 6, 376, 17, 1 |
| Three cells | 307 | 3 | 90 | 0 | 0, 389, 11, 0 |
| Pros and cons | 360 | 18 | 22 | 0 | 373, 0, 27, 0 |
| Recipe | 347 | 3 | 50 | 0 | 395, 0, 5, 0 |
| Dialogue | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Scan with wide sentence spaces and uneven boxes | 380 | 0 | 20 | 0 | 0, 0, 273, 127 |
| Scan with a picture and its labels | 0 | 387 | 11 | 2 | 0, 49, 88, 263 |
| Scan with columns as close as words | 341 | 0 | 58 | 1 | 0, 0, 392, 8 |
| Raised and lowered text | 400 | 0 | 0 | 0 | 0, 0, 2, 398 |
| Slanted stamp | 0 | 400 | 0 | 0 | 0, 399, 1, 0 |
| Chart with a legend | 0 | 400 | 0 | 0 | 0, 0, 0, 400 |
| Numbered recitals | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Columns between page rules | 400 | 0 | 0 | 0 | 76, 324, 0, 0 |
| Drop capitals | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| Bibliography | 400 | 0 | 0 | 0 | 400, 0, 0, 0 |
| **All 14,000** | **11,790** | **1,720** | **483** | **7** | **10,103, 1,762, 930, 1,205** |

Invoices, three cells and recipes warn more often than in version 3, because a table that holds much prose is reported as `prose-in-picture`.

The generator and the rules have the same author, so real documents do worse. The next section shows how much.

About 125 rules were removed or reversed one at a time, and the unit suite was run against each change. Every rule that the review named fails a test when it is gone. Six others do not: a second check for scattered pages, a limit that only saves time, three limits that send unusual tables and loose rows to a picture, and the check that throws when the ledger does not add up, because it never fires.

### Hyphens and time

Each of the 112 authored hyphenation points was tested as a line end. 92 rejoined and 20 kept a visible hyphen (18%). None of the 16 authored compounds was destroyed, nor any in a separate list of 71 in `reconstruct.test.ts`.

Median times in milliseconds on the development PC in Node, five runs each, alternating with the engine at `8c33261`, while other work used the machine:

| Document | Extraction | Damage check | Reconstruction | Before: extraction, reconstruction |
| --- | --- | --- | --- | --- |
| Book, 309 pages | 7,164 | 241 | 1,061 | 6,302, 416 |
| 200 pages that share a 3.6 MB logo | 2,034 | 1,301 | 392 | 1,275, 202 |
| Novel, 35 pages | 642 | 45 | 132 | 427, 70 |

The engine at `8c33261` had no damage check. Version 3 costs 6 to 10 ms more per page, mostly for reading every drawing operator and form entry. The version between them needed 28 s for the damage check of the 200 pages in the review. Version 4 costs more again. For the 16 real documents, reconstruction took 1.3 to 2.5 times as long as version 3, at most 1.8 s for one book, and extraction with reading stayed about the same. Reconstruction is synchronous, so a large book will block the main thread unless it moves to a worker. Memory was measured for large scans only, see [ADR 0002](../adr/0002-local-pdf-inspection.md).

## Real documents

The third [M1 review](m1-review.md) used 16 real files and called nine of them misleading. They and their text are not in the repository. To measure your own files, run

```sh
node scripts/document-report.mjs <folder or PDF ...> [--save <folder>]
```

It prints the pages with text, page pictures, pages with warnings, share of words in pictures and seconds for each file, and how often each warning appears. It prints no text of the documents. Only `--save` writes the result with its text, to the folder you name. It runs the app's own code in the Chromium that Playwright installed, so scans are read as in the app. Nothing leaves the computer.

Grades are the builder's own, from looking at five or more pages of each file next to the original. **They were given by the author of the rules and need an independent check.** Page counts are before and after as text, page pictures, and pages with warnings.

| Document | Grade before (review) | Grade now | Before | Now |
| --- | --- | --- | --- | --- |
| Machine learning paper, LaTeX | Misleading | Good | 36, 0, 0 | 36, 0, 1 |
| Physics paper, two columns | Misleading | Good | 16, 0, 1 | 16, 0, 0 |
| Language paper, two columns | Misleading | Good | 11, 0, 2 | 11, 0, 1 |
| Detective stories, two columns | Usable | Good | 136, 0, 0 | 142, 0, 0 |
| Novel | Usable | Good | 479, 0, 472 | 479, 0, 1 |
| Tax form | Poor | Usable, as whole pages | 0, 0, 2 | 0, 2, 2 |
| Economic report with charts | Misleading | Good | 35, 0, 1 | 36, 0, 0 |
| Manual on concrete, scan | Misleading | Usable | 32, 1, 5 | 32, 2, 7 |
| Children's book, scan | Misleading | Usable | 12, 28, 28 | 29, 11, 8 |
| Science book, scan | Misleading | Usable | 11, 19, 20 | 29, 1, 1 |
| Old report, scan | Misleading | Usable | 16, 4, 6 | 16, 4, 1 |
| Textbook | Usable | Good | 30, 0, 3 | 30, 0, 1 |
| Water report with tables | Poor | Usable | 29, 0, 2 | 29, 0, 0 |
| Slides | Poor | Usable, as whole pages | 20, 33, 15 | 0, 89, 0 |
| EU regulation, German | Misleading | Good | 44, 0, 0 | 44, 0, 0 |
| Software manual | Usable | Good | 199, 0, 37 | 213, 1, 3 |

What is still wrong on them:

- In the concrete manual, a table with leader dots and fractions is read in pieces, with wrong fractions. Its page has a warning.
- In the children's book, the perforated library stamps become garbage words. One of the two pages has no warning. Rows of stars are small pictures.
- An index page of the science book is in the wrong order, with a warning.
- Words that Tesseract misreads with high confidence stand in the text without a warning, and so do captions it mangled.
- Slides and forms cannot be reflowed, searched by paragraph or enlarged as text.
- The dots that lead to a page number stay in contents lists.

Fifteen further files from official sources were used as a check, in three sets. Each set was looked at only after the rules were written. General faults it showed were then fixed, so only the first look counts.

| Set | Documents and grade at first look |
| --- | --- |
| 1 | Medical article: Good. Security guideline: Good. Court opinion: Usable. German parliament record: Usable. Aviation handbook: Misleading, a page number inside a sentence. Science magazine of 1882: Misleading, columns mixed. |
| 2 | Federal gazette, three columns: Good. Charter, scan: Usable. Web standard: Usable, bullets apart from their items. Farm bulletin, scan: Usable. Psychology article: Poor, parts of formulas in the text. |
| 3 | Bill with numbered lines: Good. Act of Parliament: Usable, page numbers in the text. Spanish gazette, scan: Usable. Cookbook, scan: Good. |

After the fixes the magazine is still Poor. Ten of its 16 pages are pictures, and at least one page has articles out of order without a warning.

### Fourth review

The fourth review added 17 files. Version 4 is compared with version 5 on both sets, 33 files and 1,804 pages. The table counts pages with a warning and leaves out files where the number stayed the same.

| Document | Version 4 | Version 5 |
| --- | --- | --- |
| Mathematics paper | 16 | 3 |
| Fossil article, author's version | the file was refused | 3 of 35 |
| Physics textbook | 5 | 3 |
| Children's book in colour, scan | 9 | 14 |
| Book on atoms, scan | 6 | 7 |
| Manual on concrete, scan | 7 | 10 |
| Old report, scan | 1 | 2 |
| Software manual | 3 | 2 |
| **All 33 files** | **73 of 1,769** | **70 of 1,804** |

Twenty of the warned pages were drawn at random and compared with the original by the builder. On 14, text was wrong, or a passage could be seen only as a picture. Four were blank sheets of a scan, where the warning is needless. Two others, a page of mathematics and a library stamp, were right as well.

What is still wrong:

- Two figures side by side can have their titles joined into one paragraph.
- A header of several lines above a table can stand as loose text in a wrong order. The pages seen had a warning.
- In the children's book, passages around a drawing are pictures. They cannot be reflowed.

## Failed and unproven cases

- `novel.pdf` keeps “harbour-master” where the author wrote one word. That is its whole error.
- Headings printed exactly like body text stay paragraphs, as in `academic.pdf`. OCR text has no bold, so small bold headings are missed there too.
- A code sample is one picture. In a document set mostly in a typewriter face, code is treated as prose and loses its lines.
- Few words that recognition got wrong inside a good passage stay as text. The page has a warning only when their confidence is low or a picture holds other sentences of the page.
- A wrong name for a character is found only for symbol fonts and a few signs. A letter that is swapped for another letter is not noticed.
- Headers and page numbers are found only when they repeat. A single-page document keeps its page number as text.
- A gutter as narrow as a space is found in scans only when it repeats in six lines. Shorter columns that close can be read across.
- A wrong order without a warning is still possible, at about 1 in 2,000 random pages and more often on old magazines, where pictures reach across parts of two columns.
- A table without rules on a scan can fall into one picture and loose text cells without a warning.
- The part of a formula below a fraction bar can stand as text under the picture of the formula.
- Small caps and bold headings of two lines can be split into a heading and a paragraph.
- Paragraphs beside a figure in a narrow scanned column can break at each line.
- A printer's production line that differs on each page stays in the text.
- A hidden text layer from another scanner is treated and reported as recognized text. It is not read again when it is poor.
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
- `tests/reconstruction.spec.ts` reads JPEG 2000, JBIG2, 600-dpi scans and borrowed fonts in the browser under a strict content policy. The browser tests for scans with drawings and for form entries are in `tests/ocr-quality.spec.ts` and `tests/pdf-inspection.spec.ts`. The late font and split metrics cases are covered with a simulated page in `extract-page.test.ts`.

## Resume

Have someone else grade real documents that the rules have not seen, magazines and scans with tables above all. Add a synthetic page to `real-conditions.test.ts` for each defect and never the document. Reading a poor hidden text layer again with Tesseract is the largest open step. The offline dictionary could replace the word lists in `text.ts` for hyphens.
