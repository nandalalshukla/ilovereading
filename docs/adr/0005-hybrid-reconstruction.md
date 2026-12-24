# 0005. Rebuild text from geometry and keep the rest as source regions

**Status** Accepted for M1. Thresholds need owner approval after more real documents have been measured.

Reconstruction runs in two steps. Extraction turns each PDF.js page into plain `SourcePage` data with canonical coordinates. A pure function then turns those pages into a `ReflowDocument`. It uses no DOM and no PDF.js, so digital text and OCR words follow the same path and the rules can be tested without a browser.

Order comes from geometry and never from the order of the PDF's content. Columns need at least three facing lines of prose on each side of a gutter. Figures, tables, and displayed equations stay pictures of the source, with their text kept for search and screen readers. When the order, reading direction, or characters cannot be trusted, the whole page becomes one region with a warning. A readable page may therefore appear as a picture, which we prefer to prose in the wrong order.

Every page has a ledger. Each run is in a text block, in a region, or listed as a repeated header, footer, or page number. The function throws if the numbers do not add up.

A line-end hyphen is removed only with evidence: the joined word appears elsewhere, one fragment is a known suffix, or a fragment of up to three letters is not a word. An earlier rule also joined any two unknown fragments. It rejoined more words, but destroyed 21 of 40 compounds in a separate check, so we dropped it. A leftover hyphen is a visible flaw, while a destroyed compound changes the text.

Tagged PDF structure, outlines, and annotations are not used yet. Lone rules, page backgrounds, and frames around prose are treated as decoration and are not recorded, because the contract has no place for them. The original page remains the reference for all of these.
