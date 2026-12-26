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

## Round 2

Two fresh reviewers checked commit `eb68bf1` with new documents. U1 to U22 are fixed except U3, U7 and U20, which are partly fixed. Q1, Q6, Q8, Q10 to Q12, Q18 and Q20 to Q23 are fixed. Q2 to Q5, Q7, Q9, Q13, Q14, Q17 and Q19 are partly fixed, with the remainder below.

| ID | Severity | Finding |
| --- | --- | --- |
| R1 | Blocker | Pictures over 16 megapixels vanish with no warning, so a 600 dpi scan opens as an empty book and a blank original page (`maxImageSize`) |
| R2 | Blocker | JPEG 2000 and corrupt JPEG pictures leave a hole with no warning, in the original view too (`useWasm: false`, no decoder files). JBIG2 is suspected |
| R3 | Blocker | A CV, weekly plan, A/B over C/D answers and two-row OLD/NEW clauses are read in the wrong order with no warning (`pairRows`, `isColumn`) |
| R4 | Blocker, regression | Two-column exercises, short items and one page of three-column prose are read across (`cellStarts`, `hasInnerCells`). The previous engine read them correctly |
| R5 | Blocker | Charts on a frame or tint and full-page vector maps are dropped as decoration |
| R6 | Blocker | After a page of more than 4 MB, damage on later pages is not checked and not reported |
| R7 | Blocker | Roman poem numbers are removed as page numbers, and the note does not quote them |
| R8 | Should fix | After an app update the status says ready while the new cache is incomplete, and the next offline start fails |
| R9 | Should fix | Low-confidence OCR noise replaces signatures, ticked boxes and handwriting on scans |
| R10 | Should fix | Yes/No boxes are separated from their questions. A single bullet becomes a picture |
| R11 | Should fix, regression | The damage check takes 28 s on 200 pages that share a 3.6 MB logo |
| R12 | Should fix | "Page 3 of 12" stays in the text. The branch that removes it cannot run |
| R13 | Should fix | Cancel while opening a book leaves the PDF worker running |
| R14 | Should fix | Repairing a stored file keeps the text extracted from the damaged copy |
| R15 | Should fix | Arrow keys do nothing after returning to the Reader |
| R16 | Should fix | Several rules can be removed without any unit test failing |
| R17 | Nit | Korean words gain a space at line joins, Arabic heh and Hebrew brackets come out wrong, adjacent names with initials become a list |
| N1 | Should fix | Tick boxes and inline fractions take a row of their own, can land on another page than their text, and are announced as "Figure" |
| N2 | Should fix | The focus ring on the book is painted over in narrow or short windows |
| N3 | Should fix | A damaged page or missing form entry is not marked at the place where it is missing |
| N4 | Should fix | Storage says text was saved for all pages of a damaged file |
| N6 | Should fix | At 400% zoom a page holds one line |
| N7 | Should fix | Struck-out text is not exposed to assistive technology |
| N8 | Nit | Entries with a gap or a new page above them look like continued paragraphs |
| N9 | Nit | The reason given for photographs is the one meant for tables |
| N10 | Nit | "Check and repair" gives no result when all is well. A missing sample offline suggests trying another file |
| N11 | Nit | The original-page dialog starts on a button that does nothing |
| N12 | Nit | The menu wraps in WebKit at 360 px |

R15 was also reported as N5.

## Round 3, real documents

A fresh reviewer opened 16 real, openly licensed or public-domain PDFs with commit `3d427d6` and compared pages by eye. The files are not in the repository. **Good 0, Usable 4, Poor 3, Misleading 9.** Misleading means that content was lost, changed or reordered without a warning. The reviewer's verdict was that the reflow view was not good enough to build M2 on.

| Document | Type | Grade |
| --- | --- | --- |
| Mamba (arXiv 2312.00752) | LaTeX, one column | Misleading |
| GW150914 (arXiv 1602.03837) | Publisher PDF, two columns | Misleading |
| Sentence-BERT (arXiv 1908.10084) | LaTeX, two columns | Misleading |
| Adventures of Sherlock Holmes (sherlock-holm.es) | Novel, two columns | Usable |
| Pride and Prejudice (planetebook.com) | Novel | Usable |
| IRS Form 1040 | Form | Poor |
| Economic Report of the President 2024, 36 pages | Report with charts | Misleading |
| Concrete Around the Home, 1922 | Scan | Misleading |
| Alice, 1911, 40 pages | Scan with hidden text | Misleading |
| Origin of Species, 30 pages | Scan with hidden text | Misleading |
| Minister at Large, Lowell, 1868, 20 pages | Scan | Misleading |
| OpenStax Psychology 2e, 30 pages | Textbook | Usable |
| USGS Circular 1441, 30 pages | Report with maps | Poor |
| NASA Open Science Essentials | Slides | Poor |
| EU AI Act, German, 44 pages | Law | Misleading |
| Bash Reference Manual | Manual | Usable |

| ID | Severity | Finding |
| --- | --- | --- |
| S1 | Blocker | Lines of old scans are cut at the wide space after a full stop and the pieces read as columns. Sentences are reordered in 4 of 4 scans, mostly without a warning |
| S2 | Blocker | Exponents and error bounds leave their sentence: "2²⁰ ≈ 1M tokens" becomes "2 tokens" |
| S3 | Blocker | A symbol font shows "=" as "¼", "+" as "þ". Bars over letters are dropped as decoration |
| S4 | Blocker | The arXiv side stamp is mixed into the abstract |
| S5 | Blocker | Chart legends lose their coloured keys |
| S6 | Blocker | Recital and article numbers stand before the wrong paragraph |
| S7 | Blocker | A scan's hidden text layer is treated as digital text: no notice, words shrunk to superscript |
| S8 | Should fix | Two-column prose between two page rules becomes a "table" picture |
| S9 | Should fix | Drop capitals land in the wrong line |
| S10 | Should fix | A form becomes one row per field, about 13 reader pages |
| S11 | Should fix | Footers with an unreadable digit, "44/144" and large headers stay in the text |
| S12 | Should fix | Warnings are missing where text is wrong and present on 472 of 479 pages where it is right |
| S13 | Should fix | When small table text dominates, body text counts as titles and paragraphs run together |
| S14 | Should fix | Many pages are only a small page picture: Alice 28 of 40, Origin 19 of 30, slides 33 of 89, Bash 32 of 214 |
| S15 | Should fix | "Medi" fonts are not known as bold. Paragraphs that start with "Figure 1 shows" become captions. Hyphen rules are English only |

## Round 4, blind check on new documents

The author of the round 3 fixes graded the 16 documents again and called 9 Good and 7 Usable. A new reviewer then opened 16 documents that nobody on the project had used, with commit `dade046`, and compared 6 to 10 pages of each by eye. **Good 4, Usable 4, Poor 1, Misleading 6, does not open 1.** The self-graded result does not hold for new documents.

| Document | Type | Grade | Pages right |
| --- | --- | --- | --- |
| Frankenstein (planetebook.com) | Novel | Good | about 5 of 6 |
| Little Brother (craphound.com) | Novel, two columns | Good | 6 of 6 |
| Stranger Things Happen (archive.org) | Stories | Good | about 6 of 7 |
| Madame Bovary (Bibliothèque électronique du Québec) | French novel | Good | 6 of 6 |
| Walden, 1854 (archive.org) | Scan with hidden text | Usable | about 5 of 6 |
| The Atom and the Bohr Theory, 1923 (archive.org) | Scan | Usable, low | about 5 of 8 |
| MIT 6.0001 Lecture 1 (MIT OCW) | Slides | Usable | about 7 of 8 |
| NASA Systems Engineering Handbook | Manual | Usable | about 6 of 10 |
| A Midsummer Night's Dream (folger.edu) | Verse drama | Poor | 2 of 7 |
| On a conjecture of Marton (arXiv 2311.05762) | Maths | Misleading | 2 of 6 |
| Bedmap2 (The Cryosphere) | Two-column science | Misleading | 4 of 6 |
| Raft (USENIX ATC 2014) | Two-column computing | Misleading | 5 of 6 |
| Light and Matter, chapters 4 and 5 | Physics textbook | Misleading | about 3 of 7 |
| Think Python, chapters 3 to 5 | Programming textbook | Misleading | 7 of 9 |
| The Wizard of Oz, 1900 (archive.org) | Illustrated scan | Misleading | about 6 of 10 |
| Homo naledi (eLife 09560) | Biology | Does not open | 0 of 6 |

The reviewer also graded four of the round 3 documents without seeing the author's grades: EU AI Act Good, Alice Usable, Mamba Misleading, GW150914 Misleading. The author had called Mamba and GW150914 Good.

| ID | Severity | Finding |
| --- | --- | --- |
| T1 | Blocker | A page whose pieces are counted twice stops the whole file from opening, with no reason and no original view |
| T2 | Blocker | Misnamed font characters become other valid ones: "⩽" reads as "6", "/" as "=" |
| T3 | Blocker | Text that a figure clips away is inserted into sentences: "±130 m" reads as "43±130 m" |
| T4 | Blocker | Text beside drawings in illustrated scans is lost or garbled |
| T5 | Blocker | Two algorithms side by side, and terms with their definitions, are read in the wrong order |
| T6 | Blocker | Program code is joined into prose when 60% of a column is code |
| T7 | Blocker | A displayed equation leaves the sentence it belongs to |
| T8 | Blocker | Bars and tildes over letters are lost, so two different matrices read the same |
| T9 | Blocker | Order, character, mark and scan warnings are only behind "Check text", not on the page |
| T10 | Should fix | Verse drama has line numbers between the verses |
| T11 | Should fix | Tables come out half as text and half as picture. Web addresses are split |
| T12 | Should fix | Scans open slowly, 1.2 to 2.5 s per page, also when they have a text layer. A 312-page book took 376 s |

The reviewer's verdict: reliable for digital prose in simple layouts, usable with care for clean prose scans and simple slides, not reliable for maths, papers with formulas or algorithms, programming books, textbooks with inline equations, verse drama and illustrated scans. Stored highlights should keep the source page, the box on it and the quoted text, because every engine change moves reflow positions.

**What followed** The author fixed T1 to T3 and T5 to T9. T4 is partly fixed, and T10 to T12 are open.

## Round 5, final blind measure

A new reviewer graded 12 more documents that nobody had used, without reading the earlier grades, and repeated 9 earlier ones, with commit `cbce4dd`. **New documents: Good 2, Usable 3, Poor 4, Misleading 3, and 69 of 98 compared pages right.** The files were chosen before any was opened in the app.

| New document | Type | Grade | Pages right |
| --- | --- | --- | --- |
| The Call of the Wild (ibiblio.org) | Novel | Good | 8 of 9 |
| Eloquent JavaScript, chapters 2 and 3 | Programming textbook | Good | 8 of 8 |
| Dubliners (planetebook.com) | Stories | Usable | 9 of 9 |
| Sanche et al. (CDC, EID 26(7)) | Medical paper | Usable | 5 of 7 |
| LibreOffice Writer Guide, chapter 1 | Manual | Usable | 8 of 8 |
| Makers (craphound.com) | Novel | Poor | 6 of 8 |
| Paradise Lost (planetebook.com) | Poetry | Poor | 1 of 8 |
| On Liberty (archive.org) | Scan with handwriting | Poor | 5 of 7 |
| Snakes (archive.org) | Illustrated scan | Poor | 6 of 8 |
| Erdős discrepancy (arXiv 1509.05363) | Maths | Misleading | 2 of 9 |
| BERT (ACL N19-1423) | Two-column computing | Misleading | 6 of 7 |
| Introduction to Probability, chapter 2 | Maths textbook | Misleading | 5 of 10 |

| Repeated document | Grade | Pages right |
| --- | --- | --- |
| Raft | Usable | 7 of 7 |
| Think Python | Usable | 7 of 8 |
| Mamba | Usable | 10 of 10 |
| Homo naledi, now opens | Poor | 7 of 9 |
| The Wizard of Oz | Poor | 7 of 10 |
| Marton | Misleading | 7 of 8 |
| Bedmap2 | Misleading | 7 of 8 |
| Light and Matter | Misleading | 6 of 8 |
| GW150914 | Misleading | 8 of 9 |

One wrong passage without a note is enough for Misleading. BERT, Marton, Bedmap2 and GW150914 have one each.

| ID | Severity | Finding | State |
| --- | --- | --- | --- |
| V1 | Blocker | "p ≠ 3" reads as "p = 3" in LaTeX files that do not name the characters of the TeX symbol font | Fixed after the review |
| V2 | Blocker | Visible hyphens encoded as soft hyphens are lost, 321 in one novel | Fixed after the review |
| V3 | Blocker | "√3" followed by more text reads as "3", with the root sign elsewhere | Fixed after the review |
| V4 | Blocker | The bar of a root reads as "ffiffiffi" without a note | Shown as a picture and noted after the review |
| V5 | Blocker | Tall signs within a line, ⋃, ∑ and ∫, move to another place in the sentence | Open |
| V6 | Blocker | Table labels and margin captions join the sentence beside them | Open |
| V7 | Should fix | Poetry loses its line breaks, without a note | Open |
| V8 | Should fix | 6 of 22 notes stand at pages that are right. One note for several pages stands only at the first | Open |
| V9 | Should fix | Signs shown as small pictures are missing from copied text | Open |
| V10 | Should fix | Pictures of illustrated scans appear after 3 to 7 seconds | Open |

V1 to V4 were fixed and checked by the lead on the same files, not by an independent reviewer. The grades above are from before those fixes and were not raised.

The reviewer's verdict: plain modern prose, manuals and programming books can mostly be trusted. Check formulas and tables of papers against the original. Do not rely on it for mathematics. Poetry loses its lines. A page without a note is not proof that the page is right.
