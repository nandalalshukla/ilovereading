# 0007. Paginate measured text and turn pages with CSS transforms

**Status** Accepted for the M1 feasibility lab. Revisit after tests on real phones and with screen readers.

**Pagination.** The browser lays out blocks in a hidden column that uses the same React components and styles as the page. Pages are cut at the measured lines, and each page renders only its own slice of the text. CSS columns would have kept the whole book mounted. Canvas text measuring would have needed its own line breaking and could disagree with the page. Work is split into batches of about 12,000 characters, so the browser can respond between them. A book of about 100,000 words took 0.7 s in Chromium with a longest batch of 27 ms. A cut paragraph has to break into the same lines as the whole one, so automatic hyphenation and balanced wrapping are off and text is not justified.

A line of body text is a whole number of pixels high, and the space above text is a whole number of lines. The paginator adds the rest of a line around headings and pictures, so lines on facing pages are level. Lines in a paragraph follow from its height, because raised characters would blur measured boundaries. A heading starts a new page when it opens a PDF page and the previous PDF page was left at least a tenth of its height short. In two-column PDFs this can also happen when a section ends early in the last column.

**Anchors.** A highlight or reading position stores block ranges, the quote and 32 characters of context on each side. It is placed only when the quote and the context on both sides match. A changed or repeated passage that cannot be told apart stays unresolved and is listed as such. Page numbers are never stored. The position changes only when the reader moves, so repeated layout changes do not drift.

**Page turn.** `page-flip` 2.0.7 draws a more realistic curl, but was rejected on measured behaviour with real text in Chromium:

| | `page-flip` | CSS turn |
| --- | --- | --- |
| Dragging across text | Folds the page and selects nothing. Selection works only with all its pointer input off. | Selects text |
| Keyboard, reduced motion | None. Still animates under `prefers-reduced-motion`. | Both supported |
| Pages mounted for 750 pages | 750 | At most 6 |
| Style writes per second while idle | 840, from an animation loop that never stops | 0 |
| 1100 to 420 px window | Two 210 px pages, 769 px of text cut off | Repaginates |
| Ownership of page elements | Moves, clones and deletes them, which conflicts with React | React keeps them |

It has had no release since 2022. The shipped turn rotates the page elements themselves about the spine and follows a finger. The leaf darkens towards its free edge and casts a shadow that moves with it. Only transform and opacity change per frame. The viewing distance is calculated from the page size, so that the raised leaf stays within the desk around the book. A fixed 5000 px would still cut off about 20 px of its corners at 1440 by 900. It can be reversed or cancelled at any point. Remove the `page-flip` dependency.

Highlights live in memory only until the storage work provides durable records.
