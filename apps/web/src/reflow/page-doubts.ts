import type { PageCoverage, PageWarning, ReflowDocument } from '../document/model';
import { formatPages } from './coverage-notes';

export type PageDoubt = {
  /** Where the doubt begins, and the page to compare with. */
  pageIndex: number;
  /** Goes for the book as a whole, so it belongs before all of its text. */
  isWholeBook: boolean;
  text: string;
};

type DoubtKind = {
  warnings: readonly PageWarning[];
  isScan?: true;
  /** After "On PDF page 6, ". */
  first: string;
  /** After another doubt about the same pages. */
  also: string;
};

const poorScan: DoubtKind = {
  warnings: ['low-confidence-ocr'],
  first: 'the scan was hard to read, so expect mistakes in the text.',
  also: 'The scan was also hard to read, so expect mistakes in the text.',
};

const scan: DoubtKind = {
  warnings: [], isScan: true,
  first: 'the text was read from a scan, so some words may be wrong.',
  also: 'The text was read from a scan, so some words may also be wrong.',
};

/** In the order in which they are said. */
const kinds: readonly DoubtKind[] = [
  {
    warnings: ['uncertain-order'],
    first: 'the order of the text may be wrong.',
    also: 'The order of the text may also be wrong.',
  },
  {
    warnings: ['possible-garbled-text'],
    first: 'some characters may be wrong.',
    also: 'Some characters may also be wrong.',
  },
  {
    warnings: ['meaning-marks-lost'],
    first: 'marks such as fractions, accents or crossed-out words may be missing.',
    also: 'Marks such as fractions, accents or crossed-out words may also be missing.',
  },
  scan,
  poorScan,
  {
    warnings: ['text-truncated', 'text-unreadable'],
    first: 'some text could not be read and is missing.',
    also: 'Some text could also not be read and is missing.',
  },
  {
    warnings: ['ocr-failed', 'ocr-required'],
    first: 'text in a picture could not be read and may be missing.',
    also: 'Text in a picture could not be read and may also be missing.',
  },
  {
    warnings: ['graphics-unreadable'],
    first: 'pictures could not be checked and may be missing.',
    also: 'Pictures could not be checked and may also be missing.',
  },
  {
    warnings: ['damage-unchecked'],
    first: 'something may be missing, because the page could not be checked for damage.',
    also: 'Something else may be missing, because the page could not be checked for damage.',
  },
];

/** Said already by the notice about damage. */
const impliedByDamage: readonly PageWarning[] = ['text-truncated', 'text-unreadable', 'graphics-unreadable', 'damage-unchecked'];

/** Below this, page numbers say more than a share of the book. */
const minBookPages = 4;
const mostPages = 0.8;
/** With more gaps, a list of the pages would be longer than the message. */
const maxParts = 3;

type Row = { pages: readonly number[]; where: string; isWholeBook: boolean };

function placeOf(pages: readonly number[]) {
  const parts = pages.filter((page, index) => page !== pages[index - 1]! + 1).length;
  return parts > maxParts
    ? `On PDF page ${pages[0]! + 1} and others up to page ${pages.at(-1)! + 1}` : `On PDF ${formatPages(pages)}`;
}

/** Pages in a row are one place. One page between them without the doubt does not make it two. */
function toRows(affected: ReadonlySet<number>, textPages: readonly number[]): Row[] {
  if (textPages.length >= minBookPages && affected.size >= textPages.length * mostPages) {
    const where = affected.size === textPages.length ? 'Throughout this book' : 'On most pages of this book';
    return [{ pages: [...affected], where, isWholeBook: true }];
  }
  const rows: number[][] = [];
  let last = -Infinity;
  textPages.forEach((page, position) => {
    if (!affected.has(page)) return;
    if (position - last <= 2) rows.at(-1)!.push(page);
    else rows.push([page]);
    last = position;
  });
  return rows.map((pages) => ({ pages, where: placeOf(pages), isWholeBook: false }));
}

/** What a reader has to know before trusting the text of a page. Pages that are shown as pictures speak for themselves. */
export function pageDoubts({ blocks, coverage }: ReflowDocument): PageDoubt[] {
  const withText = new Set<number>();
  const scanned = new Set<number>();
  for (const { type, origin, sources } of blocks) {
    if (type === 'region') continue;
    for (const { pageIndex } of sources) {
      withText.add(pageIndex);
      if (origin === 'ocr') scanned.add(pageIndex);
    }
  }
  const pages = coverage.filter(({ pageIndex }) => withText.has(pageIndex)).sort((a, b) => a.pageIndex - b.pageIndex);
  const textPages = pages.map(({ pageIndex }) => pageIndex);
  const has = ({ warnings, isScan }: DoubtKind, page: PageCoverage) => (
    (isScan && scanned.has(page.pageIndex)) || warnings.some((warning) => (
      page.warnings.includes(warning) && !(page.warnings.includes('page-damaged') && impliedByDamage.includes(warning))
    ))
  );
  const rowsOf = (kind: DoubtKind) => toRows(new Set(pages.filter((page) => has(kind, page)).map(({ pageIndex }) => pageIndex)), textPages);

  const poorPlaces = new Set(rowsOf(poorScan).map(({ where }) => where));
  const doubts = new Map<number | 'book', PageDoubt & { lastPlace: string }>();
  for (const kind of kinds) {
    for (const { pages: [pageIndex], where, isWholeBook } of rowsOf(kind)) {
      // A scan that was hard to read is a scan.
      if (pageIndex === undefined || (kind === scan && poorPlaces.has(where))) continue;
      const key = isWholeBook ? 'book' : pageIndex;
      const known = doubts.get(key);
      const text = known?.lastPlace === where ? kind.also : `${where}, ${kind.first}`;
      doubts.set(key, {
        pageIndex: Math.min(pageIndex, known?.pageIndex ?? pageIndex), isWholeBook, lastPlace: where,
        text: known ? `${known.text} ${text}` : text,
      });
    }
  }
  return [...doubts.values()].map(({ pageIndex, isWholeBook, text }) => ({ pageIndex, isWholeBook, text }))
    .sort((a, b) => Number(b.isWholeBook) - Number(a.isWholeBook) || a.pageIndex - b.pageIndex);
}
