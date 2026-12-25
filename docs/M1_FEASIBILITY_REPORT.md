# M1 feasibility report

**For** the owner's review before M2. **Date** 2026-12-25. **Branch** `build/reader-beta`.

## Verdict

The app works as planned in desktop browsers: a PDF it has never seen opens as a reflowed book, with English text recognition and a dictionary, with the network switched off. No dependency has to be replaced, except the page-flip library, which was rejected.

**The quality of the reflowed text depends on the kind of document.** An independent reviewer compared 12 new documents with their originals. 69 of 98 pages were right.

| Kind of document | Today |
| --- | --- |
| Modern novels, manuals, programming books | Mostly reliable |
| Two-column papers | Good to read. Check formulas and tables in the original |
| Old scans | Readable in part. The reader says so |
| Poetry and verse drama | Line breaks are lost, without a note |
| Mathematics and physics | Not reliable. A sign can change or move without a note |

The original page is always one press away and is never changed.

Three more things are not proven:

1. **Real phones.** Nothing ran on an iPhone, an Android phone or real Safari.
2. **Very large files in long sessions.** Memory grows with each page viewed, and WebKit crashed on the 252 MB, 1,000-page file.
3. **Assistive technology.** Names, roles and focus are tested. No screen reader was used.

**Recommendation** Accept M1 as a feasibility result and start M2, the library, on two conditions:

- Stored highlights and positions keep the original page, the place on it and the quoted words. Every improvement to the text changes the reflowed positions, so those can only be a cache.
- Reconstruction stays open work, measured by blind review. Until formulas are safe, mathematical documents should open in the original view.

## The M1 checklist

| Spike item | Result | Evidence |
| --- | --- | --- |
| Local picker, page count, text with positions, original view | Works | `tests/pdf-inspection.spec.ts` |
| Reflow of a clean novel | Works. 0.010% character errors, one wrong hyphen | [Reconstruction](agents/reconstruction.md) |
| Two columns, figures, equations, tables | Works on fixtures, partly on real documents. Uncertain layouts usually become a picture or carry a note | [Review](agents/m1-review.md) |
| Local OCR, only where needed, forced option | Works. At most 0.4% character errors on five synthetic scans at 200 dpi. Real old scans are much worse | [OCR](agents/ocr-quality.md) |
| Mixed pages without duplicated text | Works on fixtures | Same |
| Selectable text, changing font and window, stable highlight and position | Works in three browser engines | [Reflow](agents/reflow.md) |
| Page turn and reduced motion | Works with a small CSS turn. `page-flip` rejected | [ADR 0007](adr/0007-pagination-and-page-turn.md) |
| Staged copy, checkpoint, interrupted job | Works. A closed tab leaves no partial book | [Storage](agents/storage.md) |
| 250 MB and 1,000 pages | Works in Chromium and Firefox, with the memory limits below | Same |
| Offline restart, network blocked | Works, including after an app update | [ADR 0004](adr/0004-offline-lab-cache.md) |
| Offline English dictionary | Works. 9.3 MB, 97% of running words in two novels | [Dictionary](agents/dictionary.md) |
| Asset licences | Listed, with open questions | [Asset licences](ASSET_LICENSES.md) |

## Measurements

One machine: Intel Core i7-8665U, 16 GB, Windows 10, headless Chromium 161, shared with other work. Treat times as indicative.

| Measure | Target | Measured |
| --- | --- | --- |
| First page of a stored PDF | under 3 s | 0.27 s for 1,000 pages, 0.85 s for 252 MB |
| Import of 250 MB | none set | 5.5 s, 84 MB/s including the checksum |
| Dictionary lookup, already used, p95 | under 200 ms | 23 ms, or 61 ms with the CPU slowed six times |
| Text recognition | none set | 2 to 3.4 s per page |
| Laying out 100,000 words | no long freeze | 0.7 s in total, 27 ms longest batch |
| Page turn, CPU slowed four times | 60 fps | Median frame 16.7 ms, p95 33.4 ms |
| Peak renderer memory, copying 250 MB | bounded | 207 MiB resident, 135 MiB private |
| Peak renderer memory, viewing 20 pages of that file | bounded | 338 MiB resident, 418 MiB private |
| Peak renderer memory, one 600-dpi A4 scan | bounded | 395 MB as JPEG, 1.13 GB uncompressed |

Not measured: offline start time, search, anything on a phone.

## What the independent reviews changed

Reviewers who had not written the code tested five builds. [Their findings](agents/m1-review.md) matter for planning, because the authors' own tests passed every time.

- Rounds 1 and 2 used made-up documents. They found 15 ways to lose or reorder content while the app said that nothing was wrong.
- Round 3 used 16 real documents: none was Good, and 9 misled the reader.
- After the fixes, the author graded the same files as 9 Good and none misleading. Round 4 took 16 new files and found 4 Good and 6 misleading, and one did not open.
- Round 5, after more fixes, took 12 new files: 2 Good, 3 Usable, 4 Poor and 3 misleading. All opened.

The samples are small and differ in difficulty, so rounds 4 and 5 do not show a trend. Four causes from round 5 were fixed afterwards. That was checked on the same files only, so the grades stand.

**Lesson for M2 and M3** Never accept the author's own grades. Measure with documents that nobody on the project has used.

## Known limits

Readers can still be misled in these cases, without a warning:

- Tall signs within a line, such as ∑, ∫ and ⋃, can stand in another place in the sentence.
- Table labels and margin captions can join the sentence beside them.
- Words that recognition misreads with high confidence.
- Poetry runs on without its line breaks.
- Signs shown as small pictures are missing from copied text.
- A wrong reading order on an unusual layout.
- Tick marks in a symbol font without a character map read as letters.
- Raised and crossed-out text on scans is read as ordinary text.
- Some damage in compressed pictures, and changed bytes that still decode.
- Text hidden under a black box in the PDF is extracted and shown.

These cases are visible to the reader or only inconvenient:

- Old scans open slowly, about 1 to 2.5 s per page. A 312-page book took 376 s.
- Text beside drawings in old scans is often shown as cut-up pictures.
- About a quarter of the notes about doubtful pages stand at pages that are right.
- Password-protected PDFs cannot be opened in the reader yet.
- The reader accepts 32 MB. Storage opens larger files, but the two are not connected yet.
- Upside-down scans are not turned automatically. They are flagged as unreliable.
- Right-to-left pages always carry a warning, and paragraphs can split.
- Highlights last only until the tab is closed. Durable annotations are M5.

## Decisions for the owner

1. **Accept M1 and start M2?** The recommendation is yes, on the two conditions above, with two real phones early.
2. **Which documents must the beta handle?** Proposed: prose first. Mathematics and poetry open in the original view until they are safe.
3. **Quality thresholds.** Proposed: at most 2% character errors on the scan fixtures, a scan warning below a mean confidence of 80, and for M3 at least 90% of pages right on new prose documents, graded blind.
4. **Recognition resolution.** Proposed: 200 dpi, at most 4 million pixels per page.
5. **Large files.** Accept memory that grows with the pages viewed in M1, and give the reader a reopen limit in M2?
6. **Liberation fonts.** PDF.js includes them under GPL v2 with a font exception. They are not shipped, so a PDF that names Helvetica or Arial without containing it is drawn in a system font. Ship them or not?
7. **Dictionary privacy.** Before the offline files are saved, a lookup asks the server for a slice of about 660 entries, which hints at the word. Should lookup wait until the full dictionary is saved?
8. **Reference devices.** Which phones and browser versions must work?

## Try it

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Open `/app` at the address that `pnpm preview` prints.

1. **Reader** Open the sample novel, turn pages, select a sentence and highlight it, then change the text size.
2. **Reader** Open one of your own PDFs. Grey notes mark doubtful pages. Press **Check text** to see what was left out. `node scripts/document-report.mjs <folder>` prints counts for a whole folder.
3. **Offline use** Press **Save for offline use**, switch the network off, reload, and open another PDF.
4. **Storage** Add a PDF, close the tab during the copy, and open it again.
