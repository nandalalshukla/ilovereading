# M1 feasibility report

**For** the owner's review before M2. **Date** 2026-12-25. **Branch** `build/reader-beta`.

## Verdict

The core idea works in desktop browsers. A PDF the app has never seen can be read as a reflowed book, with English text recognition and a dictionary, with the network switched off. No dependency has to be replaced, except the page-flip library, which was rejected.

Three things are not proven, and they decide how risky M2 is:

1. **Real documents.** Every test PDF is synthetic. No published novel, LaTeX paper or real scan has been measured.
2. **Real phones.** Nothing ran on an iPhone, an Android phone or real Safari.
3. **Very large files in long sessions.** Memory grows with each page viewed, and WebKit crashed on the 252 MB, 1,000-page file.

Recommendation: spend the first days of M2 on ten to twenty real documents and two real phones, before building the library.

## The M1 checklist

| Spike item | Result | Evidence |
| --- | --- | --- |
| Local picker, page count, text with positions, original view | Works | `tests/pdf-inspection.spec.ts` |
| Reflow of a clean novel | Works. 0.010% character errors, one wrong hyphen | [Reconstruction](agents/reconstruction.md) |
| Two columns, figures, equations, tables | Works on fixtures. Uncertain layouts become a picture or carry a warning | Same |
| Local OCR, only where needed, forced option | Works. At most 0.4% character errors on five synthetic scans at 200 dpi | [OCR](agents/ocr-quality.md) |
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

QA and UI reviewers who had not written the code tested two builds. [Their findings](agents/m1-review.md) matter for planning, because the authors' own tests passed both times.

- Round 1 found nine ways to lose or reorder content while the app said that nothing was left out.
- Round 2 used new documents. It confirmed most fixes and found six more, two of them caused by the fixes.
- The reading-order rules were then replaced by one policy: read down unless there is proof of rows, and show a picture or a warning when unsure. A generator of random layouts now tests it.

On 10,000 random digital pages, 4 came out in a wrong order without a warning, against 2,432 before. On 2,500 pages as recognized words it was 10, against 597. The author of the rules also wrote that generator, so expect real documents to do worse.

**Lesson for M2 and M3** Keep an independent review with new documents at each milestone. Do not trust fixture scores alone.

## Known limits

Readers can still be misled in these cases, without a warning:

- A rare wrong reading order, at the rates above.
- Some damage in compressed pictures, and changed bytes that still decode.
- Text hidden under a black box in the PDF is extracted and shown.
- Tick marks in a symbol font without a character map read as letters.
- Raised and crossed-out text on scans is read as ordinary text.

These cases are visible to the reader or only inconvenient:

- Password-protected PDFs cannot be opened in the reader yet.
- The reader accepts 32 MB. Storage opens larger files, but the two are not connected yet.
- Upside-down scans are not turned automatically. They are flagged as unreliable.
- Right-to-left pages always carry a warning, and paragraphs can split.
- Highlights last only until the tab is closed. Durable annotations are M5.

## Decisions for the owner

1. **Accept M1 and start M2?** The recommendation is yes, with real documents and phones first.
2. **Quality thresholds.** Proposed: at most 2% character errors on the scan fixtures, a scan warning below a mean confidence of 80, and at least 98% of random column prose correct as text.
3. **Recognition resolution.** Proposed: 200 dpi, at most 4 million pixels per page.
4. **Large files.** Accept memory that grows with the pages viewed in M1, and give the reader a reopen limit in M2?
5. **Liberation fonts.** PDF.js includes them under GPL v2 with a font exception. They are not shipped, so a PDF that names Helvetica or Arial without containing it is drawn in a system font. Ship them or not?
6. **Dictionary privacy.** Before the offline files are saved, a lookup asks the server for a slice of about 660 entries, which hints at the word. Should lookup wait until the full dictionary is saved?
7. **Reference devices.** Which phones and browser versions must work?

## Try it

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Open `/app` at the address that `pnpm preview` prints.

1. **Reader** Open the sample novel, turn pages, select a sentence and highlight it, then change the text size.
2. **Reader** Open one of your own PDFs. Press **About** or **Check text** to see what was left out.
3. **Offline use** Press **Save for offline use**, switch the network off, reload, and open another PDF.
4. **Storage** Add a PDF, close the tab during the copy, and open it again.
