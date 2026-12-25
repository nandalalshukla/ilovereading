import type {
  Block, InlineRegion, InlineStyle, NormBox, PageCoverage, PageWarning, ReflowDocument, SourcePage, TextRun,
} from './model.ts';
import { lowOcrConfidence } from './model.ts';
import { areaOf, centerInside, findOrientation, heightOf, makeFrame, median, overlap, unionAll, widthOf } from './geometry.ts';
import type { Box, Frame } from './geometry.ts';
import { goesOnAsText, isProse, isRegion, letterWidth, needsSpace, piecesOf, segmentText, toRows, toSegments, verticallyAligned } from './layout.ts';
import type { Element, Piece, Region, Row, Segment } from './layout.ts';
import { isDisplaySize, readBlocks, readColumn, settleEdges, sizeTolerance } from './paragraphs.ts';
import type { Column, ColumnEdges, Draft, TextDraft } from './paragraphs.ts';
import { hasLooseEnds, orderElements } from './reading-order.ts';
import { joinDefinitions } from './definitions.ts';
import { placeEntries, readEntries } from './entries.ts';
import { isScanFont } from './glyph-names.ts';
import { attachInline, findAnswerGrid, gatherFormulas } from './inline.ts';
import { cutAtPictures, findCaption } from './figures.ts';
import { findNoise, findRegions, hasUnreadLeaders } from './regions.ts';
import type { Omitted } from './regions.ts';
import { averageConfidence, leastConfidence, showUnread } from './scanned-text.ts';
import { findMarginMarks, findRepeatedInk, findRunningContent } from './running.ts';
import {
  appendText, buildVocabulary, dropFromEnd, endsSentence, findMisnamedFonts, hasFragileScript, hasPersianLetters, hasUnknownCharacters,
  isMonospaced, isRightToLeft, isWholeWord, joinLines, joinsHangul, joinsWithoutHyphen, joinsWithoutSpace, mayBreakHangul, normalizeText,
  toArabicLetters,
} from './text.ts';
import type { TextBuilder, Vocabulary } from './text.ts';

/** Part of every revision ID, so changed rules never reuse old block IDs. */
const engineVersion = 5;
const wholePage: NormBox = [0, 0, 1, 1];

type PreparedPage = {
  page: SourcePage;
  frame: Frame;
  pieces: Piece[];
  offAxis: Piece[];
  warnings: Set<PageWarning>;
  /** Text and drawing cannot be separated safely, so the page is shown as it is. */
  keepWhole: boolean;
};

/** Invisible text below a scan, and text in the fonts of one, was recognized by the program that made the file. It knows no fonts. */
const asRecognized = ({ text, bbox, fontSize }: TextRun): TextRun => ({ text, bbox, fontSize, origin: 'ocr' });

/**
 * The height of a recognized word depends on its letters, and a small caption can be as high as
 * the text. How wide the letters of a whole line run tells its size much better. What width goes
 * with what size is learned from the document, and small differences from its usual size are errors.
 */
function evenOutSizes(pages: readonly (readonly Piece[])[]) {
  const lines = pages.flatMap((pieces) => {
    const words = pieces.filter(({ run }) => run.origin === 'ocr');
    const found: Piece[][] = [];
    for (const [index, word] of words.entries()) {
      const before = words[index - 1];
      if (before && word.order === before.order + 1 && verticallyAligned(before.box, word.box)) found.at(-1)!.push(word);
      else found.push([word]);
    }
    return found;
  }).map((words) => {
    // The box of a dash can reach into the next line, which would put the words of both into one.
    const usualHeight = median(words.map(({ box }) => heightOf(box)));
    for (const [index, word] of words.entries()) {
      // The nearer one stands on the same line. The other may be the last word of the line above.
      const apart = ({ box }: Piece) => Math.max(box[0] - word.box[2], word.box[0] - box[2]);
      const [neighbour] = [words[index - 1], words[index + 1]].flatMap((other) => other && heightOf(other.box) <= usualHeight * 1.6 ? [other] : [])
        .sort((a, b) => apart(a) - apart(b));
      if (heightOf(word.box) <= usualHeight * 1.6 || !neighbour || /^\p{Lu}+$/u.test(word.text.trim())) continue;
      word.box = [word.box[0], neighbour.box[1], word.box[2], neighbour.box[3]];
      word.size = neighbour.size;
    }
    return { words, height: median(words.map(({ size }) => size)), ...letterWidth(words) };
  });
  const usual = median(lines.filter(({ letters }) => letters >= 20).map(({ height, width }) => height / width));
  const sized = lines.map(({ words, height, letters, width }) => {
    // Letters set apart in a title or a stretched line only look large, so few of them prove nothing.
    const largest = height * (letters >= 30 ? 1.4 : 1);
    const isCapitals = words.every(({ text }) => text === text.toUpperCase());
    return { words, letters, size: letters >= 12 && usual > 0 && !isCapitals ? Math.min(largest, Math.max(height * 0.7, width * usual)) : height };
  });
  const body = median(sized.flatMap(({ size, letters }) => Array<number>(Math.ceil(letters / 20)).fill(size)));
  const bodyHeight = median(lines.filter(({ letters }) => letters >= 20).map(({ height }) => height), body);
  for (const { words, size } of sized) {
    const isUsual = [body, bodyHeight].some((known) => Math.abs(size - known) < known * 0.12);
    for (const word of words) word.size = isUsual ? body : size;
  }
}

function preparePage(page: SourcePage, toLetters: (text: string) => string): PreparedPage {
  const warnings = new Set(page.warnings);
  const { turns, certain, offAxis } = findOrientation(page);
  const frame = makeFrame(page, turns);
  const scans = page.graphics.filter(({ hiddenText }) => hiddenText).map(({ bbox }) => bbox);
  const pieces: Piece[] = [];
  const offAxisPieces: Piece[] = [];
  for (const [index, source] of page.runs.entries()) {
    const run = scans.some((scan) => centerInside(source.bbox, scan)) || isScanFont(source.fontName) ? asRecognized(source) : source;
    const piece: Piece = {
      run, text: normalizeText(toLetters(run.text)), box: frame.toFrame(run.bbox), source: run.bbox, size: run.fontSize * page.height, order: index,
      ...(run.origin === 'digital' ? { drawn: index } : {}),
    };
    (offAxis.has(source) ? offAxisPieces : pieces).push(piece);
  }

  const recognized = page.runs.filter(({ origin }) => origin === 'ocr');
  const confidence = averageConfidence(recognized) ?? lowOcrConfidence;
  if (recognized.length > 0) {
    warnings.delete('ocr-required');
    if (recognized.length === page.runs.length) warnings.delete('possible-garbled-text');
    if (confidence < lowOcrConfidence) warnings.add('low-confidence-ocr');
  }
  const isUnread = recognized.length > page.runs.length / 2 && confidence < leastConfidence;
  if (!certain) warnings.add('uncertain-order');
  if (page.runs.some(({ text }) => isRightToLeft(text))) warnings.add('uncertain-order');
  // Fields, stamps or damage on an otherwise empty page would leave no trace in the text.
  const showsNothing = page.runs.length === 0 && page.graphics.length === 0 &&
    (warnings.has('page-damaged') || warnings.has('annotations-not-in-text'));
  const keepWhole = showsNothing || isUnread || !certain || warnings.has('possible-garbled-text') || warnings.has('text-truncated') ||
    warnings.has('text-unreadable') || (page.runs.length === 0 && warnings.has('ocr-required'));
  return { page, frame, pieces, offAxis: offAxisPieces, warnings, keepWhole };
}

/** The size most lines of text are set in. Words in tables and drawings count only where there is nothing else. */
function findBodySize(segments: readonly Segment[], origin: TextRun['origin']) {
  const own = segments.filter(({ pieces }) => pieces[0]!.run.origin === origin);
  const lines = own.filter((segment) => (segmentText(segment).match(/\p{L}{2,}/gu)?.length ?? 0) >= 5);
  const pieces = (lines.length >= 5 ? lines : own).flatMap((segment) => segment.pieces);
  const weights = new Map<number, number>();
  for (const { size, text } of pieces) {
    const bin = Math.round(size * 2) / 2;
    weights.set(bin, (weights.get(bin) ?? 0) + text.length);
  }
  if (origin === 'ocr') {
    const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0);
    let seen = 0;
    for (const [bin, weight] of [...weights].sort(([a], [b]) => a - b)) {
      seen += weight;
      if (seen >= total / 2) return bin;
    }
  }
  return [...weights].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 12;
}

function wholePageRegion(pieces: Piece[], frame: Frame): Region {
  return { kind: 'unknown', box: [0, 0, frame.width, frame.height], pieces };
}

type PageLayout = {
  columns: Column[];
  leftovers: Region[];
  /** Pictures behind prose. They are shown in front of the first text printed on them. */
  backdrops: Region[];
  omitted: Omitted[];
  whole: Region | null;
};

/** Slides hold few words, on wide pages, whose places beside pictures and arrows carry the meaning. */
function isSlideshow(pages: readonly PreparedPage[]) {
  const wide = pages.filter(({ frame }) => frame.width > frame.height * 1.2);
  const words = median(pages.map(({ pieces }) => pieces.reduce((total, { text }) => total + (text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0)));
  return pages.length >= 3 && wide.length >= pages.length * 0.7 && words < 150;
}

/** Letters and theses from a typewriter. One chapter full of program code does not make a book one of them. */
function isTypewritten(segments: readonly Segment[]) {
  const lettersOf = (own: readonly Segment[]) => own.reduce((total, { pieces }) => total + pieces.reduce((sum, { text }) => sum + text.trim().length, 0), 0);
  return lettersOf(segments.filter((segment) => isMonospaced({ segments: [segment] }))) >= lettersOf(segments) * 0.6;
}

type PageContext = {
  bodySize: number;
  repeatedInk: ReadonlySet<NormBox>;
  misnamedFonts: ReadonlySet<string>;
  isSlide: boolean;
  isTyped: boolean;
};

function layoutPage(prepared: PreparedPage, pieces: Piece[], { bodySize, repeatedInk, misnamedFonts, isSlide, isTyped }: PageContext): PageLayout {
  const { page, frame, offAxis, warnings } = prepared;
  const whole = (): PageLayout => ({
    columns: [], leftovers: [], backdrops: [], omitted: [],
    whole: { ...wholePageRegion([...pieces, ...offAxis], frame), ...(warnings.has('page-damaged') ? { loss: 'content' as const } : {}) },
  });
  if (prepared.keepWhole) return whole();

  const unreadInk = page.unreadInk?.filter((ink) => !repeatedInk.has(ink));
  const found = findRegions(page.graphics, unreadInk, [...pieces, ...offAxis], frame, bodySize);
  if (found.wholePage) return whole();
  for (const ink of page.unreadInk ?? []) {
    if (repeatedInk.has(ink)) found.omitted.push({ box: frame.toFrame(ink), reason: 'decoration' });
  }
  const sideways = new Set(offAxis);
  const entries = readEntries(page.entries ?? [], found.regions, found.backdrops, frame);
  // The shape on the page is right where the name of the character is not.
  const signs = found.pieces.filter((piece) => !sideways.has(piece) && (piece.run.unsure || misnamedFonts.has(piece.run.fontName ?? '')) && piece.text.trim())
    .map((piece): Region => ({ kind: 'figure', box: piece.box, pieces: [piece], inline: 'icon', label: '' }));
  const shown = new Set(signs.flatMap(({ pieces: own }) => own));
  const lined = toSegments(found.pieces.filter((piece) => !sideways.has(piece) && !shown.has(piece)));
  // A form is filled in by eye. Its fields apart from their places say nothing.
  if ((page.entries?.length ?? 0) >= Math.max(12, lined.length * 0.1)) return whole();
  if (hasUnreadLeaders(lined)) return whole();
  const noise = findNoise(lined, bodySize);
  const { segments, alone } = attachInline(
    cutAtPictures(noise.segments, entries.regions, bodySize), [...entries.regions.filter(({ inline }) => inline), ...entries.ticks, ...signs],
  );
  const regions = [...entries.regions.filter(({ inline }) => !inline), ...noise.regions, ...alone];
  const answers = findAnswerGrid(segments, regions, bodySize);
  const frames = found.omitted.flatMap(({ box, reason }) => reason === 'decoration' && widthOf(box) > bodySize * 8 && heightOf(box) > bodySize * 15 ? [box] : []);
  const arrange = (own: readonly Segment[]) => {
    const lines = new Set(own);
    const pictures = [...regions.filter((region) => !answers?.used.has(region)), ...answers ? [answers.grid] : []].map((region): Element => {
      const caption = findCaption(region, [...lines], bodySize);
      if (caption.length === 0) return { box: region.box, region };
      for (const segment of caption) lines.delete(segment);
      return { box: unionAll([region.box, ...caption.map(({ box }) => box)]), region, caption };
    });
    // No cut between blocks may run through a fraction that is taller than its line.
    const boxOf = ({ box, inline = [] }: Segment) => inline.reduce((all, region) => region.inline === 'fraction' ? unionAll([all, region.box]) : all, box);
    const formulas = gatherFormulas(lines, bodySize).map((region): Element => ({ box: region.box, region }));
    return { pictures, order: orderElements([...[...lines].map((segment) => ({ box: boxOf(segment), segment })), ...pictures, ...formulas], frames) };
  };
  const free = segments.filter((segment) => !answers?.used.has(segment));
  let { pictures, order } = arrange(free);
  const isCertain = order !== null && !order.doubtful && !hasLooseEnds(order);
  const joined = joinDefinitions(free, isCertain ? order!.leaves.map(({ elements }) => elements.flatMap((element) => isRegion(element) ? [] : [element.segment])) : null);
  if (joined) ({ pictures, order } = arrange(joined));
  // Only plain text on a slide can do without its place there.
  if (isSlide && (order?.leaves.length !== 1 || order.doubtful || [...regions, ...found.backdrops].some(({ inline }) => !inline))) return whole();
  if (order && (order.doubtful || hasLooseEnds(order))) warnings.add('uncertain-order');
  const columns = order?.leaves.map((leaf) => readColumn(leaf, page.pageIndex, bodySize, { marks: found.marks, pictures: pictures.map(({ box }) => box), isTyped }));
  if (!columns || columns.some((column) => column === null)) {
    warnings.add('uncertain-order');
    return whole();
  }
  const readable = columns.filter((column) => column !== null);
  if (readable.some(({ gapped }) => gapped)) warnings.add('uncertain-order');
  for (const region of alone) if (entries.ticks.includes(region)) region.loss = 'annotation';
  const unplaced = placeEntries(readable, entries.others);
  if (found.omitted.some(({ reason }) => reason === 'unplaced')) warnings.add('graphics-omitted');
  // Margin stamps and sideways labels have no place in the reading order.
  const strays = found.pieces.filter((piece) => sideways.has(piece));
  const leftovers: Region[] = strays.length > 0
    ? [{ kind: 'unknown', box: unionAll(strays.map(({ box }) => box)), pieces: strays }]
    : [];
  return {
    columns: readable, leftovers: [...unplaced, ...leftovers], backdrops: found.backdrops, omitted: found.omitted, whole: null,
  };
}

const draftText = (draft: TextDraft) => joinLines(draft.rows.map(({ row }) => row.text));

function placeBackdrops(drafts: Draft[], backdrops: readonly Region[], pageIndex: number) {
  for (const region of backdrops) {
    const at = drafts.findIndex((draft) =>
      centerInside(draft.kind === 'region' ? draft.region.box : draft.rows[0]!.row.box, region.box));
    drafts.splice(at < 0 ? drafts.length : at, 0, { kind: 'region', region, pageIndex });
  }
  return drafts;
}

/** Whether a formula, such as a lone sign at the margin, stands beside a line of the text around it and not between two. */
function isBesideText({ box }: Region, before: Draft | undefined, after: Draft | undefined) {
  return [before?.kind === 'text' && before.rows.at(-1), after?.kind === 'text' && after.rows[0]].some((line) => line &&
    overlap(box[1], box[3], line.row.box[1], line.row.box[3]) > Math.min(heightOf(box), heightOf(line.row.box)) * 0.2);
}

/** Rejoins paragraphs that a column, page or figure interrupted. */
function joinInterrupted(drafts: readonly Draft[], bodySize: number): Draft[] {
  const paragraphs = drafts.filter((draft) => draft.kind === 'text' && draft.type === 'paragraph');
  const indented = paragraphs.filter((draft) => draft.kind === 'text' && draft.startsNew).length;
  const usesIndents = indented >= 3 && indented >= paragraphs.length * 0.3;
  const joined: Draft[] = [];
  let open: TextDraft | null = null;
  for (const [index, draft] of drafts.entries()) {
    if (draft.kind === 'region') {
      // A sentence goes on after a displayed formula, which has its place in it. A figure stands anywhere.
      if (draft.wholePage || draft.region.isText === 'prose' || (draft.region.isText && draft.region.kind === 'unknown') || (draft.region.kind === 'equation' && !isBesideText(draft.region, drafts[index - 1], drafts[index + 1]))) open = null;
      joined.push(draft);
      continue;
    }
    const isNote = draft.type === 'paragraph' && open !== null && draft.size * sizeTolerance(draft.rows[0]!.row) < open.size && draft.size < bodySize * 0.95;
    if (draft.type === 'caption' || isNote) {
      joined.push(draft);
      continue;
    }
    if (open && draft.type === 'paragraph' && draft.resumes && !open.cell &&
      Math.max(open.size, draft.size) < Math.min(open.size, draft.size) * sizeTolerance(draft.rows[0]!.row)) {
      const before = draftText(open);
      const after = draftText(draft);
      const lowercase = /^["'“‘(]?\p{Ll}/u.test(after);
      const broken = /\p{L}[-\u2010\u00AD]$/u.test(before) && lowercase;
      const unfinished = !endsSentence(before);
      const sameWeight = open.rows.at(-1)!.row.bold === draft.rows[0]!.row.bold;
      // The last of some short lines, as in an address, is as long as the longest one but complete.
      const flowsOn = open.full && !draft.startsNew && (unfinished || usesIndents) && open.rows.at(-1)!.row.text.length >= 28;
      if (broken || (sameWeight && ((unfinished && lowercase && open.nearlyFull) || flowsOn))) {
        open.rows.push(...draft.rows);
        open.full = draft.full;
        open.nearlyFull = draft.nearlyFull;
        continue;
      }
    }
    joined.push(draft);
    open = draft.type === 'heading' ? null : draft;
  }
  return joined;
}

type HeadingStyle = { size: number; draft: TextDraft };

function markHeadings(drafts: readonly Draft[], bodySizeOf: (pageIndex: number) => number) {
  const texts = drafts.filter((draft): draft is TextDraft => draft.kind === 'text');
  const all = texts.map(draftText).join('');
  const letters = all.replace(/[^\p{L}]/gu, '');
  const capitals = letters.replace(/[^\p{Lu}]/gu, '');
  const capsAreRare = capitals.length < letters.length * 0.3;
  const boldLength = texts.reduce((total, draft) =>
    total + draft.rows.reduce((sum, { row }) => sum + (row.bold ? row.text.length : 0), 0), 0);
  const boldIsRare = boldLength < all.length * 0.5;

  const styles: HeadingStyle[] = [];
  for (const draft of texts) {
    if (draft.type === 'caption') continue;
    const text = draftText(draft);
    const rows = draft.rows.map(({ row }) => row);
    if (!/\p{L}|\d/u.test(text) || text.length > 200 || rows.length > 4) continue;
    const body = bodySizeOf(draft.pageIndex);
    const larger = isDisplaySize(rows[0]!, draft.size, body);
    const short = text.length <= 120 && rows.length <= 2 && !/[.,;]$/.test(text);
    const bold = boldIsRare && short && rows.every((row) => row.bold) && draft.size >= body * 0.95;
    const named = short && draft.isolated && rows.length === 1 && draft.type === 'paragraph' &&
      /^(?:chapter|part|book|section|appendix|prologue|epilogue|preface|introduction|abstract|references|contents)\b[^.!?]{0,60}$/i.test(text) &&
      text.split(' ').length <= 6;
    const words = text.replace(/[^\p{L}]/gu, '');
    const capitalized = capsAreRare && short && !isMonospaced(rows[0]!) && draft.isolated && words.length >= 4 && words === words.toUpperCase() &&
      words !== words.toLowerCase();
    if (!larger && (draft.cell || (!bold && !named && !capitalized))) continue;
    if (draft.type === 'listItem' && !larger && !bold && !capitalized) continue;
    draft.type = 'heading';
    styles.push({ size: larger ? draft.size / body : 1, draft });
  }

  const sizes: number[] = [];
  for (const { size } of [...styles].sort((a, b) => b.size - a.size)) {
    if (sizes.length === 0 || size < sizes.at(-1)! * 0.93) sizes.push(size);
  }
  return new Map(styles.map(({ size, draft }) => {
    const rank = sizes.findIndex((known) => size >= known * 0.93);
    return [draft, Math.min(3, rank + 1) as 1 | 2 | 3];
  }));
}

/** The line most of the row's letters stand on. Fonts reach about a fifth of their size below it. */
const baselineOf = ({ box, size }: Piece) => box[3] - size * 0.2;

function scriptOf(piece: Piece, row: Row, baseline: number): InlineStyle['kind'] | null {
  if (piece.run.origin !== 'digital' || piece.dropCap || !/[\p{L}\p{N}*†‡§]/u.test(piece.text)) return null;
  const raised = (baseline - baselineOf(piece)) / row.size;
  const small = piece.size <= row.size * 0.92;
  if (raised > (small ? 0.15 : 0.25)) return 'superscript';
  return raised < (small ? -0.1 : -0.25) ? 'subscript' : null;
}

/** Fits styles to the final text and joins neighbours, so one crossed-out phrase is one style. */
function tidyStyles(styles: readonly InlineStyle[], text: string): InlineStyle[] {
  const tidy: InlineStyle[] = [];
  for (const { start, end, kind } of [...styles].sort((a, b) => a.start - b.start)) {
    const inside = text.slice(start, end);
    const from = start + inside.length - inside.trimStart().length;
    const to = start + inside.trimEnd().length;
    if (to <= from) continue;
    const last = tidy.filter((style) => style.kind === kind).at(-1);
    if (last && !text.slice(last.end, from).trim()) last.end = to;
    else tidy.push({ start: from, end: to, kind });
  }
  return tidy;
}

const middleX = (box: Box) => (box[0] + box[2]) / 2;

/** Where a picture stands inside a piece of several words, at the nearest space. */
function placeWithin(piece: Piece, region: Region) {
  const share = (middleX(region.box) - piece.box[0]) / Math.max(1, piece.box[2] - piece.box[0]);
  const spaces = [...piece.text.matchAll(/\s+(?=\S)/g)].map((match) => match.index + match[0].length);
  const offset = share * piece.text.length;
  return spaces.reduce((best, at) => Math.abs(at - offset) < Math.abs(best - offset) ? at : best, share < 0.5 ? 0 : piece.text.length);
}

type BuiltText = TextBuilder & { styles: InlineStyle[]; inlineRegions: InlineRegion[] };

function buildText(draft: TextDraft, vocabulary: Vocabulary, frameOf: (pageIndex: number) => Frame): BuiltText {
  const builder: TextBuilder = { text: '', sources: [] };
  const styles: InlineStyle[] = [];
  const inlineRegions: InlineRegion[] = [];
  for (const { row, pageIndex } of draft.rows) {
    let previous: Piece | undefined;
    const main = row.segments.flatMap(({ pieces }) => pieces.filter(({ size }) => size >= row.size * 0.95));
    const baseline = median(main.flatMap((piece) => Array.from(piece.text, () => baselineOf(piece))));
    const direction = isRightToLeft(row.text) ? -1 : 1;
    const waiting = row.segments.flatMap(({ inline = [] }) => inline).sort((a, b) => (middleX(a.box) - middleX(b.box)) * direction);
    const place = (region: Region, at: number) => {
      const inside = region.label ?? regionText(region.pieces);
      inlineRegions.push({
        at, pageIndex, kind: region.inline!, bbox: frameOf(pageIndex).toSource(padded(region.box, 0.75)),
        ...(inside ? { extractedText: inside } : {}),
      });
    };
    const isBefore = (region: Region, edge: number) => (edge - middleX(region.box)) * direction > 0;
    for (const piece of row.segments.flatMap(({ pieces }) => pieces)) {
      if (piece.duplicate) continue;
      let separator: '' | ' ' = ' ';
      if (previous?.dropCap) {
        separator = isWholeWord(previous.text.trim(), piece.text, vocabulary) ? ' ' : '';
      } else if (previous) {
        separator = needsSpace(previous, piece) ? ' ' : '';
      } else if (joinsWithoutSpace(builder.text, piece.text.trimStart())) {
        separator = '';
      } else if (joinsHangul(builder.text, piece.text.trimStart(), vocabulary)) {
        separator = '';
      } else if (/\p{L}[-\u2010\u00AD]\s*$/u.test(builder.text)) {
        const trailing = builder.text.length - builder.text.trimEnd().length;
        dropFromEnd(builder, trailing);
        if (joinsWithoutHyphen(builder.text.split(' ').at(-1)!, row.text, vocabulary)) dropFromEnd(builder, 1);
        separator = '';
      }
      const before = builder.sources.length;
      const text = previous ? piece.text : piece.text.trimStart();
      appendText(builder, text, separator, { pageIndex, bbox: piece.source });
      const added = builder.sources.length > before ? builder.sources.at(-1)! : undefined;
      const [near, far] = direction > 0 ? [piece.box[0], piece.box[2]] : [piece.box[2], piece.box[0]];
      while (waiting[0] && isBefore(waiting[0], far)) {
        const region = waiting.shift()!;
        const start = added?.start ?? builder.text.length;
        place(region, direction < 0 || isBefore(region, near) ? start : start + placeWithin({ ...piece, text }, region));
      }
      if (added) {
        const { start, end } = added;
        const script = scriptOf(piece, row, baseline);
        if (script) styles.push({ start, end, kind: script });
        if (piece.run.struck) styles.push({ start, end, kind: 'strike' });
      }
      previous = piece;
    }
    dropFromEnd(builder, builder.text.length - builder.text.trimEnd().length);
    for (const region of waiting) place(region, builder.text.length);
  }
  return {
    ...builder, styles: tidyStyles(styles, builder.text),
    inlineRegions: inlineRegions.map((region) => ({ ...region, at: Math.min(region.at, builder.text.length) })),
  };
}

/** Whether a reader would look for the words of this picture in the text. */
function holdsProse({ pieces, isText }: Region) {
  // A picture is the right way to show a code sample.
  if (pieces.length === 0 || isText === 'code') return false;
  const rows = toRows(toSegments(pieces));
  const words = rows.reduce((total, { text }) => total + text.split(' ').length, 0);
  return words >= 60 && (isProse(rows) || goesOnAsText(rows));
}

function regionText(pieces: readonly Piece[]) {
  return toRows(toSegments(pieces))
    .map((row) => row.segments.map((segment) => toRowText(segment.pieces)).join('\t'))
    .join('\n');
}

function toRowText(pieces: readonly Piece[]) {
  const builder: TextBuilder = { text: '', sources: [] };
  let previous: Piece | undefined;
  for (const piece of pieces) {
    if (piece.duplicate) continue;
    const separator = previous && needsSpace(previous, piece) ? ' ' : '';
    appendText(builder, piece.text, separator, { pageIndex: 0, bbox: piece.source });
    previous = piece;
  }
  return builder.text.trim();
}

/** Readable text with characters that the font did not name, or named unreliably. */
function noteDoubtfulCharacters(draft: TextDraft, warningsOf: (pageIndex: number) => Set<PageWarning>) {
  for (const [index, { row, pageIndex }] of draft.rows.entries()) {
    const next = draft.rows[index + 1];
    if (next && mayBreakHangul(row.text, next.row.text)) warningsOf(pageIndex).add('possible-garbled-text');
    // A list's bullet often comes from a symbol font without names.
    const text = index === 0 && draft.type === 'listItem' ? row.text.replace(/^\p{Co}\s*/u, '') : row.text;
    const recognized = row.segments[0]!.pieces[0]!.run.origin === 'ocr';
    if (!recognized && (hasUnknownCharacters(text) || hasFragileScript(text))) warningsOf(pageIndex).add('possible-garbled-text');
  }
}

/** cyrb53, a small synchronous hash. It identifies a revision and is not used for security. */
function hash(text: string) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

function revisionOf(pages: readonly SourcePage[]) {
  return `r${engineVersion}-${hash(pages.map((page) => hash(JSON.stringify(page))).join())}`;
}

const padding = 2;

function padded(box: Box, by = padding): Box {
  return [box[0] - by, box[1] - by, box[2] + by, box[3] + by];
}

/** Runs one step of one page. When it fails, the page is noted and shown as a picture in the next attempt. */
type Guard = <Result>(pageIndex: number, step: () => Result, otherwise: Result) => Result;

/** The page as a picture. Nothing in it is looked at, so nothing in it can fail. */
function asPicture({ runs, warnings, ...page }: SourcePage) {
  const kept = warnings.filter((warning) => warning !== 'uncertain-order' && (warning !== 'ocr-required' || !runs.some(({ origin }) => origin === 'ocr')));
  const blank: SourcePage = {
    pageIndex: page.pageIndex, width: page.width, height: page.height, runs: [], graphics: [],
    ...(page.unseen ? { unseen: page.unseen } : {}),
    warnings: runs.length > 0 && !kept.includes('prose-in-picture') ? [...kept, 'prose-in-picture'] : kept,
  };
  return { blank, runs: runs.length, text: runs.map(({ text }) => text.trim()).join(' ') };
}

const maxAttempts = 4;

/**
 * Rebuilds the reading order of a book. A page that cannot be put together is shown as a picture
 * with a warning, and never costs the reader the other pages.
 */
export function reconstruct(pages: SourcePage[]): ReflowDocument {
  const pictures = new Set<number>();
  const attempt = (own: readonly SourcePage[], shown: ReadonlySet<number>) => {
    const failed = new Set<number>();
    try {
      return { document: rebuild(own, shown, failed), failed };
    } catch {
      return { document: null, failed };
    }
  };
  for (let count = 0; count < maxAttempts; count += 1) {
    const { document, failed } = attempt(pages, pictures);
    if (document && failed.size === 0) return document;
    // A step that reads all pages together does not say which of them it failed on.
    const suspects = failed.size > 0 ? [...failed] : pages.flatMap((page) => {
      const alone = attempt([page], pictures);
      return alone.document && alone.failed.size === 0 ? [] : [page.pageIndex];
    });
    if (suspects.length === 0) break;
    for (const pageIndex of suspects) pictures.add(pageIndex);
  }
  return rebuild(pages, new Set(pages.map(({ pageIndex }) => pageIndex)), new Set());
}

function rebuild(sourcePages: readonly SourcePage[], pictures: ReadonlySet<number>, failed: Set<number>): ReflowDocument {
  const guard: Guard = (pageIndex, step, otherwise) => {
    try {
      return step();
    } catch {
      failed.add(pageIndex);
      return otherwise;
    }
  };
  const shown = new Map(sourcePages.flatMap((page) => pictures.has(page.pageIndex) ? [[page.pageIndex, asPicture(page)] as const] : []));
  const pages = sourcePages.map((page) => shown.get(page.pageIndex)?.blank ?? page);
  const isPersian = pages.some(({ runs }) => runs.some(({ text }) => hasPersianLetters(text)));
  const prepared = pages.map((page): PreparedPage => guard(page.pageIndex, () => {
    const own = preparePage(page, isPersian ? String : toArabicLetters);
    return shown.has(page.pageIndex) ? { ...own, keepWhole: true } : own;
  }, preparePage(asPicture(page).blank, String)));
  evenOutSizes(prepared.map(({ pieces }) => pieces));
  const pageSegments = prepared.map(({ page, frame, pieces }) =>
    ({ pageIndex: page.pageIndex, frame, segments: guard(page.pageIndex, () => toSegments(pieces), []) }));
  const allSegments = pageSegments.flatMap(({ segments }) => segments);
  const digitalSize = findBodySize(allSegments, 'digital');
  const recognizedSize = findBodySize(allSegments, 'ocr');
  const lengthOf = (pieces: readonly Piece[]) => pieces.reduce((total, { text }) => total + text.length, 0);
  const bodySizes = new Map(prepared.map(({ page, pieces }) => [
    page.pageIndex,
    lengthOf(pieces.filter(({ run }) => run.origin === 'ocr')) > lengthOf(pieces) / 2 ? recognizedSize : digitalSize,
  ]));
  const bodySizeOf = (pageIndex: number) => bodySizes.get(pageIndex) ?? 12;

  const repeatedInk = findRepeatedInk(prepared.map(({ page, frame }) => ({ frame, unreadInk: page.unreadInk ?? [] })));
  const running = findRunningContent(pageSegments, digitalSize);
  const marginMarks = findMarginMarks(prepared.map(({ frame, pieces, offAxis }) => ({ frame, pieces, sideways: offAxis })));

  const isSlide = isSlideshow(prepared);
  const isTyped = isTypewritten(allSegments);
  const misnamedFonts = findMisnamedFonts(pages.flatMap(({ runs }) => runs));
  const coverage: PageCoverage[] = [];
  const layouts = prepared.map((current, index) => {
    const excluded = [
      ...pageSegments[index]!.segments.flatMap((segment) => segment.pieces.flatMap((piece) => {
        const reason = running.get(segment) ?? (marginMarks.has(piece) ? 'running-header' : undefined);
        return reason ? [{ piece, reason }] : [];
      })),
      ...current.offAxis.filter((piece) => marginMarks.has(piece)).map((piece) => ({ piece, reason: 'running-header' as const })),
    ];
    const removed = new Set(excluded.map(({ piece }) => piece));
    const rest = current.pieces.filter((piece) => !removed.has(piece));
    const { unseen = [] } = current.page;
    coverage.push({
      pageIndex: current.page.pageIndex,
      totalRuns: current.page.runs.length + unseen.length,
      inBlocks: 0,
      inRegions: 0,
      excluded: [
        ...excluded.map(({ piece, reason }) => ({ text: piece.run.text.trim(), bbox: piece.source, reason })),
        ...unseen.map(({ text, bbox }) => ({ text: text.trim(), bbox, reason: 'not-visible' as const })),
      ],
      warnings: [],
    });
    const context = { bodySize: bodySizeOf(current.page.pageIndex), repeatedInk, misnamedFonts, isSlide, isTyped };
    return guard(current.page.pageIndex,
      () => layoutPage({ ...current, offAxis: current.offAxis.filter((piece) => !removed.has(piece)) }, rest, context),
      { columns: [], leftovers: [], backdrops: [], omitted: [], whole: wholePageRegion([], current.frame) });
  });

  const edges: ColumnEdges[] = layouts.flatMap(({ columns }) => columns.map((column) => column.edges));
  const documentPitch = median(layouts.flatMap(({ columns }) => columns.flatMap(({ pitches }) => pitches)), 1.3);
  const drafts: Draft[] = layouts.flatMap(({ columns, leftovers, backdrops, omitted, whole }, index) => {
    const { pageIndex } = prepared[index]!.page;
    if (whole) return [{ kind: 'region' as const, region: whole, pageIndex, wholePage: true as const }];
    // Nobody knows what a damaged page would have said after the text that could be read.
    const rest: Draft[] = prepared[index]!.warnings.has('page-damaged')
      ? [{ kind: 'region', region: { ...wholePageRegion([], prepared[index]!.frame), loss: 'content' }, pageIndex, wholePage: true }]
      : [];
    const { frame } = prepared[index]!;
    const isScan = omitted.some(({ reason, box }) => reason === 'text-background' && areaOf(box) > frame.width * frame.height * 0.7);
    return [...placeBackdrops([
      ...guard(pageIndex, () => {
        const read = showUnread(columns.flatMap((column) =>
          readBlocks(column, settleEdges(column.edges, edges, bodySizeOf(pageIndex)), documentPitch, bodySizeOf(pageIndex))), bodySizeOf(pageIndex), isScan);
        if (read.hasLost) prepared[index]!.warnings.add('prose-in-picture');
        return read.drafts;
      }, []),
      ...leftovers.map((region) => ({ kind: 'region' as const, region, pageIndex })),
    ], backdrops, pageIndex), ...rest];
  });

  const levels = markHeadings(drafts, bodySizeOf);
  const joined = joinInterrupted(drafts, digitalSize);
  const vocabulary = buildVocabulary(joined.flatMap((draft) =>
    draft.kind === 'text' ? draft.rows.map(({ row }) => row.text) : []));

  const coverageOf = new Map(coverage.map((entry) => [entry.pageIndex, entry]));
  const frameOf = new Map(prepared.map(({ page, frame }) => [page.pageIndex, frame]));
  const warningsOf = new Map(prepared.map(({ page, warnings }) => [page.pageIndex, warnings]));
  const counts = new Map<number, number>();
  const nextId = (pageIndex: number) => {
    const count = (counts.get(pageIndex) ?? 0) + 1;
    counts.set(pageIndex, count);
    return `p${pageIndex + 1}-b${count}`;
  };

  const blocks: Block[] = [];
  const readFromScan = new Set<number>();
  const addBlock = (draft: Draft) => {
    if (draft.kind === 'region') {
      const { region, pageIndex } = draft;
      const isPage = draft.wholePage === true;
      if (!isPage && holdsProse(region)) warningsOf.get(pageIndex)!.add('prose-in-picture');
      coverageOf.get(pageIndex)!.inRegions += region.pieces.length;
      blocks.push({
        id: nextId(pageIndex),
        type: 'region',
        kind: isPage ? 'page' : region.kind,
        extractedText: (isPage && shown.get(pageIndex)?.text) || (region.label ?? regionText(region.pieces)),
        sources: [{
          pageIndex, start: 0, end: 0,
          bbox: isPage ? wholePage : frameOf.get(pageIndex)!.toSource(padded(region.box)),
        }],
        ...(region.loss ? { loss: region.loss } : {}),
        origin: 'rendered-source',
        confidence: null,
      });
      return;
    }
    const runs: TextRun[] = [];
    for (const { row, pageIndex } of draft.rows) {
      const own = row.segments.flatMap(({ pieces }) => pieces.map(({ run }) => run));
      coverageOf.get(pageIndex)!.inBlocks += own.length;
      coverageOf.get(pageIndex)!.inRegions += row.segments.flatMap(piecesOf).length - own.length;
      runs.push(...own);
      if (own.some(({ origin }) => origin === 'ocr')) readFromScan.add(pageIndex);
    }
    // One bad passage on a page that was read well otherwise.
    if ((averageConfidence(runs) ?? 100) < lowOcrConfidence * 0.9 && draftText(draft).length >= 12) warningsOf.get(draft.pageIndex)!.add('low-confidence-ocr');
    const { text, sources, styles, inlineRegions } = buildText(draft, vocabulary, (pageIndex) => frameOf.get(pageIndex)!);
    noteDoubtfulCharacters(draft, (pageIndex) => warningsOf.get(pageIndex)!);
    // Runs of invisible characters are counted but leave nothing to read.
    if (!text) return;
    const base = {
      id: nextId(draft.pageIndex), text, sources,
      origin: runs.some(({ origin }) => origin === 'ocr') ? 'ocr' as const : 'digital' as const,
      confidence: averageConfidence(runs),
      ...(styles.length > 0 ? { styles } : {}),
      ...(inlineRegions.length > 0 ? { inlineRegions } : {}),
    };
    blocks.push(draft.type === 'heading'
      ? { ...base, type: 'heading', level: levels.get(draft) ?? 3 }
      : { ...base, type: draft.type });
  };
  for (const draft of joined) guard(draft.pageIndex, () => addBlock(draft), undefined);

  for (const [index, { page, frame, warnings }] of prepared.entries()) {
    const entry = coverageOf.get(page.pageIndex)!;
    const { omitted, whole } = layouts[index]!;
    // What is shown as a picture is neither misread nor in the wrong order.
    if (whole) warnings.delete('uncertain-order');
    if (!readFromScan.has(page.pageIndex)) warnings.delete('low-confidence-ocr');
    if (omitted.length > 0) entry.omittedGraphics = omitted.map(({ box, reason }) => ({ bbox: frame.toSource(box), reason }));
    entry.warnings = [...warnings];
    const picture = shown.get(page.pageIndex);
    if (picture) {
      entry.inRegions = picture.runs;
      entry.totalRuns = picture.runs + entry.excluded.length;
    }
    // Text that is counted twice or not at all is never shown as if it were right.
    if (entry.inBlocks + entry.inRegions + entry.excluded.length !== entry.totalRuns) failed.add(page.pageIndex);
  }
  return { formatVersion: 1, revisionId: revisionOf(sourcePages), blocks, coverage };
}
