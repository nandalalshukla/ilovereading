# 0005. Rebuild text from geometry and keep the rest as source regions

**Status** Accepted for M1. Thresholds need owner approval after more real documents have been measured.

Reconstruction runs in two steps. Extraction turns each PDF.js page into plain `SourcePage` data with canonical coordinates. A pure function then turns those pages into a `ReflowDocument`. It uses no DOM and no PDF.js, so digital text and OCR words follow the same path and the rules can be tested without a browser.

Content is in the text, in a picture, or reported on its page. Nothing is left out silently. In doubt the engine keeps a picture or adds a warning. A warning on every page would teach readers to ignore all of them, so the clean fixtures must stay free of warnings.

Order comes from geometry and never from the order of the PDF's content. Columns need at least three facing lines of prose on each side of a gutter. Figures, tables, and displayed equations stay pictures of the source, with their text kept for search and screen readers. When the order, reading direction, or characters cannot be trusted, the whole page becomes one region with a warning. A readable page may therefore appear as a picture, which we prefer to prose in the wrong order. Rows whose entries start on the same line are read across, or kept as a table picture when the cells are short.

Every page has a ledger. Each run is in a text block, in a region, or listed as a repeated header, footer, or page number. The function throws if the numbers do not add up. Drawing that is left out is listed with a reason in `omittedGraphics`.

A header or page number is removed only when it repeats at one height and any number in it rises with the pages. A header in body type must also stand above text that runs on from page to page, because a line above separate texts may be their title. Doubtful lines stay. A page never loses its only line.

A picture under visible digital text is shown, and its text is also read as text. It counts as the background of a scan only when the words on it come from OCR or are invisible. Drawings elsewhere on a scan are found in its pixels, as described in [ADR 0006](0006-ocr-coordinates-and-thresholds.md).

Marks in a line can change its meaning. Raised, lowered and crossed-out text becomes a style. Fractions, icons and tick boxes that differ stay small pictures in their place, which splits the paragraph around them. Marks that look the same down one edge are bullets.

A line-end hyphen is removed only with evidence: the joined word appears elsewhere, one fragment is a known suffix, or a fragment of up to three letters is not a word. An earlier rule also joined any two unknown fragments. It rejoined more words, but destroyed 21 of 40 compounds in a separate check, so we dropped it. A leftover hyphen is a visible flaw, while a destroyed compound changes the text.

PDF.js hides damage: it turns content that it cannot decode into an empty stream and shows a blank page. The engine asks PDF.js for a copy of each page and checks there whether the content streams are complete. This costs 1 to 4 ms per page and reports `page-damaged`.

Form entries, comments and stamps are drawn on page pictures but not extracted. Their page gets `annotations-not-in-text`. Tagged PDF structure and outlines are not used yet. The page's own rotation is used only when the text does not show its direction, because the entry is often wrong. The original page remains the reference for all of these.
