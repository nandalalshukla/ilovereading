import type { PageWarning, ReflowDocument, RegionBlock } from '../document/model';
import { marksLoss, setApart } from './paginate';
import type { SourcePageSize } from './source-geometry';

export type PageNotice = { pageIndex: number; text: string };

/** What the pages need to know about the whole document, worked out once for each book. */
export type BookFacts = {
  /** Displayed sizes of the pages that have pictures. */
  pageSizes: ReadonlyMap<number, SourcePageSize>;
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

/** Said once at the end of a page's text, unless a block already marks the exact place. */
const missingFromPage: readonly { warning: PageWarning; loss: Loss; text: (page: string) => string }[] = [
  { warning: 'page-damaged', loss: 'content', text: (page) => `${page} is damaged, so text or pictures may be missing here.` },
  {
    warning: 'annotations-not-in-text', loss: 'annotation',
    text: (page) => `Form entries, comments or stamps on ${page} are only on the original page.`,
  },
  { warning: 'graphics-omitted', loss: 'picture', text: (page) => `A picture or drawing on ${page} is only on the original page.` },
];

const pageName = (pageIndex: number) => `PDF page ${pageIndex + 1}`;

export function pageNotices({ blocks, coverage }: ReflowDocument) {
  const notices = new Map<number, PageNotice[]>();
  const add = (index: number, notice: PageNotice) => notices.set(index, [...notices.get(index) ?? [], notice]);
  const lastBlocks = new Map<number, number>();
  const placed = new Set<string>();
  blocks.forEach((block, index) => {
    for (const { pageIndex } of block.sources) lastBlocks.set(pageIndex, index);
    const pageIndex = block.sources[0]?.pageIndex;
    if (block.type !== 'region' || !block.loss || pageIndex === undefined) return;
    // A damaged page shown as a picture is one page, not a place to go on from.
    if (block.loss === 'content' && !marksLoss(blocks, index)) return;
    placed.add(`${pageIndex}:${block.loss}`);
    add(index, { pageIndex, text: lossText[block.loss](pageName(pageIndex)) });
  });
  if (blocks.length === 0) return notices;
  // A page that gave no block at all is mentioned after the page before it.
  let at = 0;
  for (const { pageIndex, warnings } of coverage) {
    at = lastBlocks.get(pageIndex) ?? at;
    const text = missingFromPage
      .filter(({ warning, loss }) => warnings.includes(warning) && !placed.has(`${pageIndex}:${loss}`))
      .map((entry) => entry.text(pageName(pageIndex))).join(' ');
    if (text) add(at, { pageIndex, text });
  }
  return notices;
}

export function bookFacts(document: ReflowDocument, pageSizes: ReadonlyMap<number, SourcePageSize>): BookFacts {
  const notices = pageNotices(document);
  const apart = new Set(setApart(document.blocks));
  for (const index of notices.keys()) apart.add(index + 1);
  return { pageSizes, notices, apart };
}
