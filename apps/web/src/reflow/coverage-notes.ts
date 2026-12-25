import type { PageWarning, ReflowDocument } from '../document/model';
import { marksLoss } from './paginate';

export type CoverageNote = {
  kind: 'warning' | 'left-out' | 'picture';
  text: string;
  /** Text that was removed, quoted so that the reader can judge whether it belonged to the book. */
  removed?: string[];
};

const warningText: Record<PageWarning, string> = {
  'text-truncated': 'Some text was too long to read and is missing here',
  'text-unreadable': 'The text could not be read',
  'graphics-unreadable': 'Pictures could not be checked and may be missing here',
  'low-confidence-ocr': 'The scan is hard to read, so expect mistakes in its text',
  'ocr-required': 'This is a scan with no text to reflow yet',
  'ocr-failed': 'Text recognition did not work',
  'uncertain-order': 'The text may be in the wrong order',
  'possible-garbled-text': 'Some characters may be wrong',
  'annotations-not-in-text': 'Form entries, comments or stamps are not part of the text',
  'page-damaged': 'This part of the file is damaged, so content may be missing',
  'damage-unchecked': 'This part of the file could not be checked for damage, so something may be missing',
  'meaning-marks-lost': 'Crossed-out words, fractions or similar marks may read differently here',
  'prose-in-picture': 'A long piece of text is only shown as a picture',
  'graphics-omitted': 'A picture or drawing is only on the original page',
};

const excludedText = {
  'running-header': 'Repeated page headers',
  'running-footer': 'Repeated page footers',
  'page-number': 'Printed page numbers',
  'not-visible': 'Text that is in the file but cannot be seen on the page',
} as const;

/** One-based page numbers with runs joined, such as "pages 1–3 and 7". */
export function formatPages(pageIndexes: readonly number[]) {
  const pages = [...new Set(pageIndexes)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let index = 0; index < pages.length; index += 1) {
    const first = pages[index]!;
    while (pages[index + 1] === pages[index]! + 1) index += 1;
    const last = pages[index]!;
    parts.push(first === last ? `${first + 1}` : `${first + 1}–${last + 1}`);
  }
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.join('');
  return `${pages.length === 1 ? 'page' : 'pages'} ${list}`;
}

const maxRemoved = 12;

function pagesReadFromScans({ blocks }: ReflowDocument) {
  return blocks.flatMap((block) => (block.origin === 'ocr' ? block.sources.map(({ pageIndex }) => pageIndex) : []));
}

/** Everything the reflowed text leaves out or is unsure about, in plain language. Problems come first. */
export function coverageNotes(document: ReflowDocument): CoverageNote[] {
  const notes: CoverageNote[] = [];
  const warnings = new Map<PageWarning, number[]>();
  const excluded = new Map<keyof typeof excludedText, Map<string, number[]>>();
  const unplaced: number[] = [];
  const drawings: number[] = [];
  const backgrounds: number[] = [];
  for (const page of document.coverage) {
    for (const warning of page.warnings) {
      warnings.set(warning, [...warnings.get(warning) ?? [], page.pageIndex]);
    }
    for (const { reason, text } of page.excluded) {
      const entry = excluded.get(reason) ?? new Map<string, number[]>();
      entry.set(text.trim(), [...entry.get(text.trim()) ?? [], page.pageIndex]);
      excluded.set(reason, entry);
    }
    if (page.inBlocks + page.inRegions + page.excluded.length < page.totalRuns) unplaced.push(page.pageIndex);
    for (const { reason } of page.omittedGraphics ?? []) {
      if (reason === 'text-background') backgrounds.push(page.pageIndex);
      else if (reason !== 'unplaced' || !page.warnings.includes('graphics-omitted')) drawings.push(page.pageIndex);
    }
  }
  const scans = pagesReadFromScans(document);
  if (scans.length > 0) {
    notes.push({ kind: 'warning', text: `The text on PDF ${formatPages(scans)} was read from a scan. It may contain mistakes.` });
  }
  for (const [warning, pages] of warnings) {
    notes.push({ kind: 'warning', text: `${warningText[warning]}: PDF ${formatPages(pages)}.` });
  }
  if (unplaced.length > 0) {
    notes.push({ kind: 'warning', text: `Some text could not be placed: PDF ${formatPages(unplaced)}.` });
  }

  for (const reason of ['running-header', 'running-footer', 'page-number', 'not-visible'] as const) {
    const entries = excluded.get(reason);
    if (!entries) continue;
    const text = `${excludedText[reason]} on PDF ${formatPages([...entries.values()].flat())}.`;
    // Printed page numbers are different on every page, and a list of them says nothing.
    if (reason === 'page-number') {
      notes.push({ kind: 'left-out', text });
      continue;
    }
    const removed = [...entries].filter(([line]) => line).map(([line, pages]) => `“${line}” on ${formatPages(pages)}`);
    const more = removed.length - maxRemoved;
    notes.push({
      kind: 'left-out', text,
      removed: more > 0 ? [...removed.slice(0, maxRemoved), `and ${more} more`] : removed,
    });
  }
  if (drawings.length > 0) {
    notes.push({
      kind: 'left-out',
      text: `Drawing that looked like decoration, such as lines and bullet marks, on PDF ${formatPages(drawings)}.`,
    });
  }
  if (backgrounds.length > 0) {
    notes.push({ kind: 'left-out', text: `The picture behind the text, such as the scan itself, on PDF ${formatPages(backgrounds)}.` });
  }

  // What cannot be shown has its own warning.
  const regions = document.blocks.filter((_, index) => !marksLoss(document.blocks, index)).filter((block) => block.type === 'region');
  const pagesOf = (blocks: typeof regions) => formatPages(blocks.flatMap(({ sources }) => sources.map(({ pageIndex }) => pageIndex)));
  const wholePages = regions.filter(({ kind }) => kind === 'page');
  if (wholePages.length > 0) {
    notes.push({ kind: 'picture', text: `Shown as a picture of the whole page: PDF ${pagesOf(wholePages)}.` });
  }
  const figures = regions.filter(({ kind }) => kind === 'figure');
  if (figures.length > 0) {
    const count = figures.length === 1 ? '1 picture or drawing is' : `${figures.length} pictures and drawings are`;
    notes.push({ kind: 'picture', text: `${count} shown as on the original page: PDF ${pagesOf(figures)}.` });
  }
  const layouts = regions.filter(({ kind }) => kind !== 'page' && kind !== 'figure');
  if (layouts.length > 0) {
    const count = layouts.length === 1 ? '1 table, equation or similar part is' : `${layouts.length} tables, equations or similar parts are`;
    notes.push({
      kind: 'picture',
      text: `${count} shown as a picture of the original, because turning the layout into text could change its meaning: PDF ${pagesOf(layouts)}.`,
    });
  }
  const inline = document.blocks.flatMap((block) => (block.type === 'region' ? [] : block.inlineRegions ?? []));
  if (inline.length > 0) {
    notes.push({
      kind: 'picture',
      text: `Small pictures inside the text, such as tick boxes or fractions, are shown as on the original page: PDF ${formatPages(inline.map(({ pageIndex }) => pageIndex))}.`,
    });
  }
  return notes;
}

/** What can be said for certain when there are no notes. The ledger counts text, not meaning. */
export function plainSummary({ coverage }: ReflowDocument) {
  return coverage.some(({ totalRuns }) => totalRuns > 0)
    ? 'All the text found in the PDF is included.' : 'No text was found in the PDF.';
}
