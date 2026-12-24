import type { PageWarning, ReflowDocument } from '../document/model';

export type CoverageNote = { kind: 'warning' | 'left-out' | 'picture'; text: string };

const warningText: Record<PageWarning, string> = {
  'text-truncated': 'Some text was too long to read and is missing here',
  'text-unreadable': 'The text could not be read',
  'graphics-unreadable': 'Pictures could not be checked and may be missing here',
  'low-confidence-ocr': 'The text was recognised from a scan and may contain mistakes',
  'ocr-required': 'This is a scan with no text to reflow yet',
  'ocr-failed': 'Text recognition did not work',
  'uncertain-order': 'The text may be in the wrong order',
  'possible-garbled-text': 'Some characters may be wrong',
  'annotations-not-in-text': 'Form entries, comments or stamps are only on the original page',
  'page-damaged': 'This part of the file is damaged, so content may be missing',
  'meaning-marks-lost': 'Crossed-out words, fractions or similar marks may read differently here',
  'graphics-omitted': 'A picture or drawing is only on the original page',
};

const excludedText = {
  'running-header': 'Repeated page headers',
  'running-footer': 'Repeated page footers',
  'page-number': 'Printed page numbers',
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

/** Everything the reflowed text leaves out or is unsure about, in plain language. */
export function coverageNotes(document: ReflowDocument): CoverageNote[] {
  const notes: CoverageNote[] = [];
  const warnings = new Map<PageWarning, number[]>();
  const excluded = new Map<keyof typeof excludedText, { pages: number[]; samples: Set<string> }>();
  const unplaced: number[] = [];
  for (const page of document.coverage) {
    for (const warning of page.warnings) {
      warnings.set(warning, [...warnings.get(warning) ?? [], page.pageIndex]);
    }
    for (const { reason, text } of page.excluded) {
      const entry = excluded.get(reason) ?? { pages: [], samples: new Set<string>() };
      entry.pages.push(page.pageIndex);
      if (text.trim()) entry.samples.add(text.trim());
      excluded.set(reason, entry);
    }
    if (page.inBlocks + page.inRegions + page.excluded.length < page.totalRuns) unplaced.push(page.pageIndex);
  }
  for (const [warning, pages] of warnings) {
    notes.push({ kind: 'warning', text: `${warningText[warning]}: PDF ${formatPages(pages)}.` });
  }
  if (unplaced.length > 0) {
    notes.push({ kind: 'warning', text: `Some text could not be placed: PDF ${formatPages(unplaced)}.` });
  }
  const regions = document.blocks.filter((block) => block.type === 'region');
  const pagesOf = (blocks: typeof regions) => formatPages(blocks.flatMap(({ sources }) => sources.map(({ pageIndex }) => pageIndex)));
  const wholePages = regions.filter(({ kind }) => kind === 'page');
  if (wholePages.length > 0) {
    notes.push({ kind: 'picture', text: `Shown as a picture of the whole page: PDF ${pagesOf(wholePages)}.` });
  }
  const pictures = regions.filter(({ kind }) => kind !== 'page');
  if (pictures.length > 0) {
    const count = pictures.length === 1 ? '1 part is' : `${pictures.length} parts are`;
    notes.push({
      kind: 'picture',
      text: `${count} shown as a picture of the original, because turning the layout into text could change its meaning: PDF ${pagesOf(pictures)}.`,
    });
  }
  for (const [reason, { pages, samples }] of excluded) {
    const shown = [...samples].slice(0, 3).map((sample) => `“${sample}”`).join(', ');
    const more = samples.size > 3 ? ' and others' : '';
    notes.push({
      kind: 'left-out',
      text: `${excludedText[reason]} are left out of the text: ${shown ? `${shown}${more}, ` : ''}PDF ${formatPages(pages)}.`,
    });
  }
  return notes;
}
