# 0005. Rebuild text from geometry and keep the rest as source regions

**Status** Accepted for M1, revised for engine version 4 after a review with 16 real documents. Thresholds need owner approval.

Reconstruction runs in two steps. Extraction turns each PDF.js page into plain `SourcePage` data with canonical coordinates. A pure function then turns those pages into a `ReflowDocument`. It uses no DOM and no PDF.js, so digital text and OCR words follow the same path and the rules can be tested without a browser.

Content is in the text, in a picture, or reported on its page. Nothing is left out silently. In doubt the engine keeps a picture or adds a warning. A warning on every page would teach readers to ignore all of them, so the clean fixtures must stay free of warnings.

Two pieces of text side by side can be read down or across, and a wrong guess changes the text without a trace. The policy in `facing.ts` is:

- Columns are the default. Text that runs on from the left side to the right, numbers that rise down a side, or an alphabetical list prove them.
- Rows need entries that begin together and one more sign. That is cells of unequal height that wait for each other, labels beside longer text, numbers that count across, a repeated opening such as OLD and NEW, or a file that draws cell after cell.
- Short cells in line with each other are a table and stay a picture.
- Signs for both, or an incomplete sign for rows, are a doubt. The area stays a picture with its text for search, and the page gets `uncertain-order`.

A white gap is a gutter only when the lines around it leave the same strip free or begin at the same edge. Old books set wide spaces after a full stop, so one or two lines with a gap are the same line. In recognized text a gutter can be as narrow as a space, and then six lines have to agree. Columns that nothing proves, and a column that starts or stops inside a sentence, get `uncertain-order`.

The order in which the file draws its text counts only as one sign among others. Figures, tables, and displayed equations stay pictures of the source, with their text kept for search and screen readers. When the order, reading direction, or characters cannot be trusted, the whole page becomes one region with a warning. A readable page may therefore appear as a picture, which we prefer to prose in the wrong order.

A drawing with a structure of its own stays a picture beside the text. Only plain rules, frames and flat fills are dropped, and drawings on top of a frame are judged without it. Rules that stand at the header or footer of a page do not frame a table. The legend, axis labels and caption of a chart belong to its figure. A picture that holds much prose gets `prose-in-picture`, because the reader cannot reflow it.

Slides and pages full of form fields are shown whole. Their meaning lies in the arrangement, and pieces of them read worse than the page.

Every page has a ledger. Each run is in a text block, in a region, or listed as a repeated header, footer, or page number. The function throws if the numbers do not add up. Drawing that is left out is listed with a reason in `omittedGraphics`.

A header or page number is removed only when it repeats at one height and any number in it rises with the pages. A header in body type must also stand above text that runs on from page to page, because a line above separate texts may be their title. “Page 3 of 12” is recognized by its total. A numeral that stands above a text of its own on each page is a title and stays. Doubtful lines stay. Line numbers, letters and stamps in the margin are removed only when they return at one place on five pages. A page never loses its only line, and `excluded` quotes every line that was removed.

A picture under visible digital text is shown, and its text is also read as text. It counts as the background of a scan only when the words on it come from OCR or are invisible. Drawings elsewhere on a scan are found in its pixels, as described in [ADR 0006](0006-ocr-coordinates-and-thresholds.md).

Marks in a line can change its meaning. Raised, lowered and crossed-out text becomes a style, however far it is from its line, as long as it touches a word of it. A bar over a letter becomes a combining mark. Fractions, icons and tick boxes stay small pictures inside the paragraph, listed in `inlineRegions` with the place in the text before which they are drawn. The text inside a fraction is kept there for search. Marks that look the same down one edge are bullets.

Some fonts give their mathematical signs the names of letters. When such a sign stands where only an operator makes sense, all signs of that font are shown as small pictures.

A warning is for text the reader sees. Doubt about a removed page number or header gives none.

A line-end hyphen is removed only with evidence: the joined word appears elsewhere, one fragment is a known suffix, or a fragment of up to three letters is not a word. An earlier rule also joined any two unknown fragments. It rejoined more words, but destroyed 21 of 40 compounds in a separate check, so we dropped it. A leftover hyphen is a visible flaw, while a destroyed compound changes the text.

PDF.js hides damage: it turns content that it cannot decode into an empty stream and shows a blank page. The engine asks PDF.js for copies of up to 64 pages at a time and checks there whether the content streams are complete. Shared pictures are then copied once per group and not once per page. The check stops after 5 seconds plus 50 ms per page. Pages it did not reach get `damage-unchecked`. Where a page breaks off or a picture cannot be decoded, a region with `loss` marks the place in the text.

Form entries, comments and stamps are not extracted as text. Each becomes a region with `loss: 'annotation'` at its place in reading order, and its page gets `annotations-not-in-text`. Tagged PDF structure and outlines are not used yet. The page's own rotation is used only when the text does not show its direction, because the entry is often wrong. The original page remains the reference for all of these.
