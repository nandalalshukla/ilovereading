import type {
  Block, InlineRegion, InlineStyle, NormBox, PageCoverage, PageWarning, ReflowDocument, SourcePage, TextRun,
} from './model.ts';
import { lowOcrConfidence } from './model.ts';
import { centerInside, findOrientation, makeFrame, median, unionAll } from './geometry.ts';
import type { Box, Frame } from './geometry.ts';
import { needsSpace, piecesOf, toRows, toSegments } from './layout.ts';
import type { Element, Piece, Region, Row } from './layout.ts';
import { isDisplaySize, readBlocks, readColumn, settleEdges, sizeTolerance } from './paragraphs.ts';
import type { Column, ColumnEdges, Draft, TextDraft } from './paragraphs.ts';
import { orderElements } from './reading-order.ts';
import { placeEntries, readEntries } from './entries.ts';
import { attachInline, findAnswerGrid } from './inline.ts';
import { findRegions } from './regions.ts';
import type { Omitted } from './regions.ts';
import { findRepeatedInk, findRunningContent } from './running.ts';
import {
  appendText, buildVocabulary, dropFromEnd, endsSentence, hasFragileScript, hasPersianLetters, hasUnknownCharacters,
  isRightToLeft, isWholeWord, joinLines, joinsHangul, joinsWithoutHyphen, joinsWithoutSpace, mayBreakHangul, normalizeText,
  toArabicLetters,
} from './text.ts';
import type { TextBuilder, Vocabulary } from './text.ts';

/** Part of every revision ID, so changed rules never reuse old block IDs. */
const engineVersion = 3;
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

function preparePage(page: SourcePage, toLetters: (text: string) => string): PreparedPage {
  const warnings = new Set(page.warnings);
  const { turns, certain, offAxis } = findOrientation(page);
  const frame = makeFrame(page, turns);
  const pieces: Piece[] = [];
  const offAxisPieces: Piece[] = [];
  for (const [index, run] of page.runs.entries()) {
    const piece: Piece = {
      run, text: normalizeText(toLetters(run.text)), box: frame.toFrame(run.bbox), source: run.bbox, size: run.fontSize * page.height, order: index,
      ...(run.origin === 'digital' ? { drawn: index } : {}),
    };
    (offAxis.has(run) ? offAxisPieces : pieces).push(piece);
  }

  const recognized = page.runs.filter(({ origin }) => origin === 'ocr');
  if (recognized.length > 0) {
    warnings.delete('ocr-required');
    if (recognized.length === page.runs.length) warnings.delete('possible-garbled-text');
    const confidence = recognized.reduce((total, run) => total + (run.confidence ?? lowOcrConfidence), 0) / recognized.length;
    if (confidence < lowOcrConfidence) warnings.add('low-confidence-ocr');
  }
  if (!certain) warnings.add('uncertain-order');
  if (page.runs.some(({ text }) => isRightToLeft(text))) warnings.add('uncertain-order');
  // Fields, stamps or damage on an otherwise empty page would leave no trace in the text.
  const showsNothing = page.runs.length === 0 && page.graphics.length === 0 &&
    (warnings.has('page-damaged') || warnings.has('annotations-not-in-text'));
  const keepWhole = showsNothing || !certain || warnings.has('possible-garbled-text') || warnings.has('text-truncated') ||
    warnings.has('text-unreadable') || (page.runs.length === 0 && warnings.has('ocr-required'));
  return { page, frame, pieces, offAxis: offAxisPieces, warnings, keepWhole };
}

/** The size most characters are set in. */
function findBodySize(pieces: readonly Piece[]) {
  const weights = new Map<number, number>();
  for (const { size, text } of pieces) {
    const bin = Math.round(size * 2) / 2;
    weights.set(bin, (weights.get(bin) ?? 0) + text.length);
  }
  if (pieces.some(({ run }) => run.origin === 'ocr')) {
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

function layoutPage(prepared: PreparedPage, pieces: Piece[], bodySize: number, repeatedInk: ReadonlySet<NormBox>): PageLayout {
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
  const { segments, alone } = attachInline(
    toSegments(found.pieces.filter((piece) => !sideways.has(piece))), [...entries.regions.filter(({ inline }) => inline), ...entries.ticks],
  );
  const regions = [...entries.regions.filter(({ inline }) => !inline), ...alone];
  const answers = findAnswerGrid(segments, regions, bodySize);
  const elements: Element[] = [
    ...segments.filter((segment) => !answers?.used.has(segment)).map((segment) => ({ box: segment.box, segment })),
    ...[...regions.filter((region) => !answers?.used.has(region)), ...answers ? [answers.grid] : []].map((region) => ({ box: region.box, region })),
  ];
  const order = orderElements(elements);
  if (order?.doubtful) warnings.add('uncertain-order');
  const columns = order?.leaves.map((leaf) => readColumn(leaf, page.pageIndex, bodySize, found.marks));
  if (!columns || columns.some((column) => column === null)) {
    warnings.add('uncertain-order');
    return whole();
  }
  const readable = columns.filter((column) => column !== null);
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

/** Rejoins paragraphs that a column, page or figure interrupted. */
function joinInterrupted(drafts: readonly Draft[], bodySize: number): Draft[] {
  const paragraphs = drafts.filter((draft) => draft.kind === 'text' && draft.type === 'paragraph');
  const indented = paragraphs.filter((draft) => draft.kind === 'text' && draft.indented).length;
  const usesIndents = indented >= 3 && indented >= paragraphs.length * 0.3;
  const joined: Draft[] = [];
  let open: TextDraft | null = null;
  for (const draft of drafts) {
    if (draft.kind === 'region') {
      if (draft.wholePage) open = null;
      joined.push(draft);
      continue;
    }
    const isNote = draft.type === 'paragraph' && open !== null && draft.size < open.size * 0.9 && draft.size < bodySize * 0.95;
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
      const flowsOn = open.full && !draft.indented && (unfinished || usesIndents) && open.rows.at(-1)!.row.text.length >= 28;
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
    const capitalized = capsAreRare && short && draft.isolated && words.length >= 4 && words === words.toUpperCase() &&
      words !== words.toLowerCase();
    if (!larger && (draft.cell || (!bold && !named && !capitalized))) continue;
    if (draft.type === 'listItem' && !larger && !bold) continue;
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
const baselineOf = ({ box, size }: Piece) => box[3] - size * 0.21;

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

function averageConfidence(runs: readonly TextRun[]) {
  const values = runs.flatMap(({ origin, confidence }) => origin === 'ocr' && confidence !== undefined ? [confidence] : []);
  return values.length > 0 ? values.reduce((total, value) => total + value, 0) / values.length : null;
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

export function reconstruct(pages: SourcePage[]): ReflowDocument {
  const isPersian = pages.some(({ runs }) => runs.some(({ text }) => hasPersianLetters(text)));
  const prepared = pages.map((page) => preparePage(page, isPersian ? String : toArabicLetters));
  const digital = prepared.flatMap(({ pieces }) => pieces.filter(({ run }) => run.origin === 'digital'));
  const recognized = prepared.flatMap(({ pieces }) => pieces.filter(({ run }) => run.origin === 'ocr'));
  const digitalSize = findBodySize(digital);
  const recognizedSize = findBodySize(recognized);
  const bodySizes = new Map(prepared.map(({ page }) => [
    page.pageIndex,
    page.runs.filter(({ origin }) => origin === 'ocr').length > page.runs.length / 2 ? recognizedSize : digitalSize,
  ]));
  const bodySizeOf = (pageIndex: number) => bodySizes.get(pageIndex) ?? 12;

  const pageSegments = prepared.map(({ page, frame, pieces }) =>
    ({ pageIndex: page.pageIndex, frame, segments: toSegments(pieces) }));
  const repeatedInk = findRepeatedInk(prepared.map(({ page, frame }) => ({ frame, unreadInk: page.unreadInk ?? [] })));
  const running = findRunningContent(pageSegments, digitalSize);

  const coverage: PageCoverage[] = [];
  const layouts = prepared.map((current, index) => {
    const excluded = pageSegments[index]!.segments.flatMap((segment) => {
      const reason = running.get(segment);
      return reason ? segment.pieces.map((piece) => ({ piece, reason })) : [];
    });
    const removed = new Set(excluded.map(({ piece }) => piece));
    const rest = current.pieces.filter((piece) => !removed.has(piece));
    coverage.push({
      pageIndex: current.page.pageIndex,
      totalRuns: current.page.runs.length,
      inBlocks: 0,
      inRegions: 0,
      excluded: excluded.map(({ piece, reason }) => ({ text: piece.run.text.trim(), bbox: piece.source, reason })),
      warnings: [],
    });
    return layoutPage(current, rest, bodySizeOf(current.page.pageIndex), repeatedInk);
  });

  const edges: ColumnEdges[] = layouts.flatMap(({ columns }) => columns.map((column) => column.edges));
  const documentPitch = median(layouts.flatMap(({ columns }) => columns.flatMap(({ pitches }) => pitches)), 1.3);
  const drafts: Draft[] = layouts.flatMap(({ columns, leftovers, backdrops, whole }, index) => {
    const { pageIndex } = prepared[index]!.page;
    if (whole) return [{ kind: 'region' as const, region: whole, pageIndex, wholePage: true as const }];
    // Nobody knows what a damaged page would have said after the text that could be read.
    const rest: Draft[] = prepared[index]!.warnings.has('page-damaged')
      ? [{ kind: 'region', region: { ...wholePageRegion([], prepared[index]!.frame), loss: 'content' }, pageIndex, wholePage: true }]
      : [];
    return [...placeBackdrops([
      ...columns.flatMap((column) =>
        readBlocks(column, settleEdges(column.edges, edges, bodySizeOf(pageIndex)), documentPitch, bodySizeOf(pageIndex))),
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
  for (const draft of joined) {
    if (draft.kind === 'region') {
      const { region, pageIndex } = draft;
      const isPage = draft.wholePage === true;
      coverageOf.get(pageIndex)!.inRegions += region.pieces.length;
      blocks.push({
        id: nextId(pageIndex),
        type: 'region',
        kind: isPage ? 'page' : region.kind,
        extractedText: region.label ?? regionText(region.pieces),
        sources: [{
          pageIndex, start: 0, end: 0,
          bbox: isPage ? wholePage : frameOf.get(pageIndex)!.toSource(padded(region.box)),
        }],
        ...(region.loss ? { loss: region.loss } : {}),
        origin: 'rendered-source',
        confidence: null,
      });
      continue;
    }
    const runs: TextRun[] = [];
    for (const { row, pageIndex } of draft.rows) {
      const own = row.segments.flatMap(({ pieces }) => pieces.map(({ run }) => run));
      coverageOf.get(pageIndex)!.inBlocks += own.length;
      coverageOf.get(pageIndex)!.inRegions += row.segments.flatMap(piecesOf).length - own.length;
      runs.push(...own);
    }
    const { text, sources, styles, inlineRegions } = buildText(draft, vocabulary, (pageIndex) => frameOf.get(pageIndex)!);
    noteDoubtfulCharacters(draft, (pageIndex) => warningsOf.get(pageIndex)!);
    // Runs of invisible characters are counted but leave nothing to read.
    if (!text) continue;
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
  }

  for (const [index, { page, frame, warnings }] of prepared.entries()) {
    const entry = coverageOf.get(page.pageIndex)!;
    const { omitted } = layouts[index]!;
    if (omitted.length > 0) entry.omittedGraphics = omitted.map(({ box, reason }) => ({ bbox: frame.toSource(box), reason }));
    entry.warnings = [...warnings];
    if (entry.inBlocks + entry.inRegions + entry.excluded.length !== entry.totalRuns) {
      throw new Error(`Page ${page.pageIndex + 1} lost text during reconstruction.`);
    }
  }
  return { formatVersion: 1, revisionId: revisionOf(pages), blocks, coverage };
}
