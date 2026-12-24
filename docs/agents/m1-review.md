# M1 independent review

Two agents that did not write the code reviewed commit `fb0e0ed` in the production build on 2026-12-24. `qa` tried to break it with PDFs the authors had not tuned against. `ui` judged screenshots at five sizes, both colour schemes and all paper tones. IDs below are used in commits and in the re-check.

## QA

| ID | Severity | Finding |
| --- | --- | --- |
| Q1 | Blocker | Filled form fields and annotations are missing from the text and from the original-page view, with no warning |
| Q2 | Blocker | A picture with digital text printed over it is treated as a scan background and disappears (`regions.ts` `isScannedText`) |
| Q3 | Blocker | On a scan, a drawing above the first or below the last text row disappears (`findScanGaps`) |
| Q4 | Blocker | A page whose content stream cannot be decoded looks like a blank page |
| Q5 | Blocker | Label/value lists, glossaries, invoices and bilingual rows are read column by column, so pairs come apart (`layout.ts` `splitAt`, `orderElements`) |
| Q6 | Blocker | Body text is removed as a "repeated header": the only line on a page, or a repeated sentence at the top (`running.ts`) |
| Q7 | Blocker | Headings that differ only by a number ("Question 1", dates, years, "Slide 2", roman numerals) are removed as headers or page numbers (`runningKey`) |
| Q8 | Blocker | Strike-through, exponents and small fractions are flattened: "may ~~must~~ leave", 10⁶ as 106, ¾ as 3 |
| Q9 | Blocker | Small inline pictures and tick-box states are dropped as if they were bullets |
| Q10 | Should fix | A cached offline file with wrong content is reported as available, setup offers no repair, and the dictionary's "try again" reads the same bad copy |
| Q11 | Should fix | The repair test also deletes a second file, which hides Q10 |
| Q12 | Should fix | Adding the original PDF again does not repair a damaged stored copy of the same size |
| Q13 | Should fix | Cancel does nothing while pages are counted. Junk after the trailer makes that take minutes and blocks other imports |
| Q14 | Should fix | Spaces are inserted between Chinese and Japanese characters at line joins. Arabic comes out as presentation forms |
| Q15 | Should fix | The feasibility report is missing |
| Q16 | Should fix | `STATUS.md` and `dictionary.md` describe an older state |
| Q17 | Should fix | "Nothing was left out" claims more than a text-only ledger can know |
| Q18 | Should fix | Code samples split up, and one line became an "equation" |
| Q19 | Nit | A name with an initial ("M. Rossi") starts a list |
| Q20 | Nit | Whole-page pictures are unreadable at phone width |
| Q21 | Nit | A page with 19,500 tiny runs is judged garbled and sent to OCR for 99 s |
| Q22 | Nit | File input stays enabled without IndexedDB. An emoji lookup shows an empty word. A file name with U+202E is shown raw |
| Q23 | Suspected | Deleting a book in one tab between duplicate lookup and publish in another could leave a record without a file |

Generators and probes are in the reviewer's scratch folder and are not part of the repository.

## UI

| ID | Severity | Finding |
| --- | --- | --- |
| U1 | Blocker | A file name of about 50 characters widens the reader beyond the screen and cuts off text and controls. `.reflow-reader` needs `grid-template-columns: minmax(0, 1fr)` |
| U2 | Should fix | Focus falls to `<body>` when the focused button is disabled or removed: last page, largest text, Remove highlight, original view, Extract text, Prepare offline |
| U3 | Should fix | Arrow keys do nothing after opening a book, because focus stays on the sample button |
| U4 | Should fix | Scanned text above 80% confidence is never identified as recognised text, and Notes says no problems were found |
| U5 | Should fix | Copy feedback, including failure, is only in a visually hidden element |
| U6 | Should fix | The turning page is a flat card with no edge or cast shadow and is cut off at the top and bottom |
| U7 | Should fix | Focus outline is 1.5 to 2.5:1 when paper tone and system theme differ. 3:1 is the minimum |
| U8 | Should fix | Opening progress names the page before the one being read, and a one-page scan shows none |
| U9 | Should fix | Source pictures are glaring white patches on dark paper |
| U10 | Should fix | "View original page" sits between a figure and its caption, and repeats under one-line equations |
| U11 | Should fix | The largest text splits heading words without a hyphen at 360 px |
| U12 | Should fix | Storage errors do not name the file or mark its row |
| U13 | Should fix | Three button styles, different heading sizes, default blue links, and Delete looks like Open |
| U14 | Should fix | "Notes" is the wrong label for information about the conversion. The layout timing does not belong there |
| U15 | Should fix | Switching views closes the open book |
| U16 | Nit | Lines on facing pages do not align (9 px apart at 1440) |
| U17 | Nit | Chapters start mid-page |
| U18 | Nit | Controls are 25 to 40 px high on phones, and the text panel hides that Page turn is below |
| U19 | Nit | Wrapped bullet lines start 3 px left of the first line |
| U20 | Nit | Technical wording: "no PDF header", "lab assets", "raster images" |
| U21 | Nit | Forced colours lose the spine and progress bar, and paper choices do nothing |
| U22 | Nit | The PDF page label shows one page of a spread |
