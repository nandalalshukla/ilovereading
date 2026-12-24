# Reflow handoff

The reader at `/app#reader` opens a PDF, reconstructs it with `loadReflowDocument`, and shows it as a paginated or scrolling book. Decisions are in [ADR 0007](../adr/0007-pagination-and-page-turn.md).

## Interfaces

All files are in `apps/web/src/reflow/`.

| File | Use |
| --- | --- |
| `open-book.ts` | `openBook(source, signal, onProgress)`. `readDocument` wires in OCR per page and reports each page as it starts. Aborting the signal stops the PDF worker. |
| `locator.ts` | Pure. `createLocator`, `createPosition`, `resolveLocator` (`verified`, `moved` or `unresolved`), `sourceBoxes`, `quoteText`. |
| `paginate.ts` | Pure page cutting from measured blocks, whole-line spacing, chapter starts and text pieces for highlights and styles. `layout-document.tsx` does the measuring. |
| `page-content.tsx` | Blocks as elements, for the page and for measuring. `styles` become `sup`, `sub` and `s` around unchanged characters. |
| `coverage-notes.ts` | What the About panel says. It claims only what the coverage ledger records. |
| `dom-selection.ts` | Selection to text ranges and back. Relies on `data-block-id`, `data-start` and `data-end`, and on elements holding the block text unchanged. |
| `turn.ts`, `paged-view.tsx` | Turn rules, and the animation, swipe and edge click. |
| `session.ts` | In-memory highlights and position by revision ID. Replace with storage in M2. |

The app hides the reader instead of closing it when another view opens. `useStageSize` then keeps the last size, a layout under way stops, and coming back does not lay the book out again. `useBookLayout` skips a layout it already has.

Focus must never fall to `<body>`, because the arrow keys stop working there. Use `ActionButton` for buttons that can become unavailable. `reader.tsx` returns the focus to the page area when a focused element is removed, and `paged-view.tsx` does so before a page becomes inert.

Each layout adds a `reflow-layout` performance measure with page count, busy time and longest batch.

## Measurements

Windows 10 desktop, production build, other builders' jobs running. Load changed the results by up to two times between runs. The slower runs are shown.

| Layout | Pages | Total | Longest batch |
| --- | --- | --- | --- |
| Novel, 13 PDF pages, Chromium, first layout | 12 | 53 ms | 53 ms |
| About 100,000 words, 140 PDF pages, Chromium | 596 | 0.69 s | 27 ms |
| Same, Firefox | 596 | 1.1 s | 48 ms |
| Same, WebKit | 596 | 2.2 s | 66 ms |

Repagination of the long book after a font change had a longest frame of 17 ms in Chromium, 133 ms in Firefox and 93 ms in WebKit. Extraction time is not included. An earlier version took 9 s because each measurement left a live `Range` behind, and the browser updates every live range when a node is removed. Measuring now shares one range.

Text contrast is at least 11:1 on every paper, secondary text at least 5.8:1, and highlighted text at least 7.4:1.

## Failed or unproven

- No test on a real phone. Headless browsers have no long-press selection, so the phone test sets the selection after a real touch. The system's own selection handles and menu are untested, most importantly on iOS Safari.
- No test with a real screen reader. Only the accessibility tree was checked. A paragraph cut by a page is read as two paragraphs.
- WebKit tests time out when the machine is overloaded: 4 of 12 runs of the reading-position test failed with three parallel workers, and 14 of 14 passed one at a time with longer limits.
- Chromium ignores taps for about a second after a quick swipe when `touch-action` blocks the scroll. `paged-view.tsx` claims horizontal swipes to avoid it. It still happens after a swipe over selected text, which is left to the browser.
- The focus, spacing, forced-colour and page-turn checks of the UI review ran only in Chromium.
- A check box or inline fraction that the engine keeps as a picture stands on its own line, not inside the sentence.
- Raw swipes are tested only in Chromium, because Playwright cannot send them in Firefox or WebKit.
- A highlight can change the width of a line slightly at its edges. The page has spare room below the text, but a following page is not cut again.
- Long books cut from the start every time, so a font change waits for the whole book.
- Right-to-left text, vertical text and very large pictures have no visual test. Password entry is missing.

## Contract notes

- `ReflowDocument` has no page sizes, so the reader asks PDF.js for every page with a region before it can reserve space for the picture. `width`, `height` and `/Rotate` per page would remove that.
- Spans carry no glyph positions or text direction. A source highlight that starts or ends inside a run is an estimate from typical letter widths, within a letter or two in the samples. Sideways and right-to-left runs are highlighted whole.

## Checks

```sh
pnpm exec vitest run apps/web/src/reflow
READER_OUT_DIR=dist-reflow pnpm build
READER_OUT_DIR=dist-reflow E2E_PORT=4175 pnpm test:e2e tests/reflow.spec.ts
```

Vite 8.4 allows one preview per project. The last command fails with "Found another Vite preview process" while another builder's tests run, so run browser suites one at a time.

**Resume point** Test selection, swipes and the page turn on a real iPhone and Android phone.
