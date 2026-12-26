import type { PageWarning, ReflowDocument, RegionBlock } from '../document/model';
import { pageDoubts } from './page-doubts';
import { keepsWithNext, marksLoss, setApart } from './paginate';
import type { SourcePageSize } from './source-geometry';

export type PageNotice = { pageIndex: number; text: string };

/** What the pages need to know about the whole document, worked out once for each book. */
export type BookFacts = {
  /** Displayed sizes of the pages that have pictures. */
  pageSizes: ReadonlyMap<number, SourcePageSize>;
  /** What may be wrong with a page, by the block that starts its text. */
  startNotices: ReadonlyMap<number, readonly PageNotice[]>;
  /** What is missing from a page, by the block that ends its text. */
  notices: ReadonlyMap<number, readonly PageNotice[]>;
  /** Text that stands apart from the text before it. */
  apart: ReadonlySet<number>;
};

type Loss = NonNullable<RegionBlock['loss']>;

const lossText: Record<Loss, (page: string) => string> = {
  picture: (page) => `A picture on ${page} could not be read, so it is missing here.`,
  annotation: (page) => `A form entry, comment or stamp, shown as on ${page}. It is not in the text.`,
  content: (page) => `${page} is damaged. Text or pictures may be missing from here on.`,
};

/** Said once for a page, unless a block already marks the exact place. */
const missingFromPage: readonly { warning: PageWarning; loss: Loss; text: (page: string, isAtEnd: boolean) => string }[] = [
  { warning: 'page-damaged', loss: 'content', text: (page, isAtEnd) => `${page} is damaged, so text or pictures may be missing${isAtEnd ? ' here' : ''}.` },
  {
    warning: 'annotations-not-in-text', loss: 'annotation',
    text: (page) => `Form entries, comments or stamps on ${page} are only on the original page.`,
  },
  { warning: 'graphics-omitted', loss: 'picture', text: (page) => `A picture or drawing on ${page} is only on the original page.` },
];

const pageName = (pageIndex: number) => `PDF page ${pageIndex + 1}`;

type Notices = Map<number, PageNotice[]>;

function add(notices: Notices, index: number, { pageIndex, text }: PageNotice) {
  const entries = notices.get(index) ?? [];
  const same = entries.find((entry) => entry.pageIndex === pageIndex);
  notices.set(index, same
    ? entries.map((entry) => (entry === same ? { pageIndex, text: `${same.text} ${text}` } : entry))
    : [...entries, { pageIndex, text }]);
}

/** The block before which the reader has seen nothing of a page. Never inside a heading with its text, or a picture with its caption. */
function startOf(blocks: ReflowDocument['blocks'], pageIndex: number) {
  let index = blocks.findIndex(({ sources }) => sources.some((span) => span.pageIndex === pageIndex));
  while (index > 0 && keepsWithNext(blocks, index - 1)) index -= 1;
  return index;
}

/** All that is said about a page is one notice, except for marks at the exact place where something is missing. */
export function pageNotices(document: ReflowDocument) {
  const { blocks, coverage } = document;
  const startNotices: Notices = new Map();
  const notices: Notices = new Map();
  const lastBlocks = new Map<number, number>();
  const placed = new Set<string>();
  blocks.forEach((block, index) => {
    for (const { pageIndex } of block.sources) lastBlocks.set(pageIndex, index);
    const pageIndex = block.sources[0]?.pageIndex;
    if (block.type !== 'region' || !block.loss || pageIndex === undefined) return;
    // A damaged page shown as a picture is one page, not a place to go on from.
    if (block.loss === 'content' && !marksLoss(blocks, index)) return;
    placed.add(`${pageIndex}:${block.loss}`);
    add(notices, index, { pageIndex, text: lossText[block.loss](pageName(pageIndex)) });
  });
  if (blocks.length === 0) return { startNotices, notices };

  const missing = new Map(coverage.map(({ pageIndex, warnings }) => [pageIndex, missingFromPage.filter(({ warning, loss }) => (
    warnings.includes(warning) && !placed.has(`${pageIndex}:${loss}`)
  ))]));
  const textOf = (pageIndex: number, isAtEnd: boolean) => (missing.get(pageIndex) ?? []).map(({ text }) => text(pageName(pageIndex), isAtEnd));

  for (const { pageIndex, isWholeBook, text } of pageDoubts(document)) {
    const index = isWholeBook ? 0 : startOf(blocks, pageIndex);
    const notice = { pageIndex, text: [text, ...textOf(pageIndex, false)].join(' ') };
    missing.delete(pageIndex);
    // The page starts with a mark of its own.
    const mark = marksLoss(blocks, index) ? notices.get(index)?.[0] : undefined;
    if (mark?.pageIndex === pageIndex) notices.set(index, [{ pageIndex, text: `${notice.text} ${mark.text}` }]);
    else add(startNotices, index, notice);
  }

  // A page that gave no block at all is mentioned after the page before it.
  let at = 0;
  for (const { pageIndex } of coverage) {
    at = lastBlocks.get(pageIndex) ?? at;
    const text = textOf(pageIndex, true).join(' ');
    if (text) add(notices, at, { pageIndex, text });
  }
  return { startNotices, notices };
}

export function bookFacts(document: ReflowDocument, pageSizes: ReadonlyMap<number, SourcePageSize>): BookFacts {
  const { startNotices, notices } = pageNotices(document);
  const apart = new Set([...setApart(document.blocks), ...startNotices.keys()]);
  for (const index of notices.keys()) apart.add(index + 1);
  return { pageSizes, startNotices, notices, apart };
}
