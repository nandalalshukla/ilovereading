import { memo, useContext, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Block, RegionBlock, TextBlock } from '../document/model';
import { FactsContext, SourceContext } from './book-context';
import type { BookFacts, PageNotice } from './book-facts';
import { leadingPictures, markerWidth, TextFragment } from './inline-text';
import type { BlockHighlight } from './inline-text';
import { keepsWithNext, markerLength, marksLoss, pictureAbove } from './paginate';
import type { Fragment } from './paginate';
import { cropSize, isLowPicture, regionActionSize } from './source-geometry';
import type { CropSize } from './source-geometry';
import { renderCrop } from './source-render';

export type ContentArea = { width: number; height: number };

const regionNames: Record<RegionBlock['kind'], string> = {
  figure: 'Figure',
  table: 'Table',
  equation: 'Equation',
  unknown: 'Part of the page',
  page: 'Whole page',
};

const sourceNumber = (block: RegionBlock) => (block.sources[0]?.pageIndex ?? 0) + 1;

type PageSizes = BookFacts['pageSizes'];

/** Kept free under a picture as high as a page, for a notice of a few lines on a narrow screen. */
const noticeRoom = 120;

/** A picture as low as a line of text has its action beside it, so that it does not get a second line below. */
function hasActionBeside(block: RegionBlock, pages: PageSizes) {
  const span = block.sources[0];
  return block.kind === 'equation' || (span !== undefined && isLowPicture(span.bbox, pages.get(span.pageIndex)));
}

/** Estimated, because the notice is measured together with the picture. Where it falls short the notice takes its short form. */
function startNoticeRoom(blocks: readonly Block[], index: number, area: ContentArea, startNotices: BookFacts['startNotices']) {
  let first = index;
  while (!startNotices.has(first) && first > 0 && keepsWithNext(blocks, first - 1)) first -= 1;
  const lettersPerLine = Math.max(1, (area.width - 16) / 7);
  return (startNotices.get(first) ?? []).reduce((sum, { text }) => sum + Math.ceil(text.length / lettersPerLine) * 20 + regionActionSize + 32, 0);
}

function captionRoom(blocks: readonly Block[], index: number, area: ContentArea) {
  const captioned = [blocks[index - 1], blocks[index + 1]].some((block) => block?.type === 'caption');
  const headed = blocks[index - 1]?.type === 'heading';
  return captioned || headed ? area.height * 0.25 : 0;
}

function useViewOriginal(block: RegionBlock) {
  const source = useContext(SourceContext);
  const pageIndex = block.sources[0]?.pageIndex;
  return () => { if (pageIndex !== undefined) source?.viewOriginal(pageIndex, block.kind === 'page'); };
}

function RegionAction({ block, spaceBelow }: { block: RegionBlock; spaceBelow: number }) {
  const open = useViewOriginal(block);
  const isPage = block.kind === 'page';
  const number = sourceNumber(block);
  return (
    <div className="reflow-region-action" style={{ blockSize: regionActionSize, marginBlockEnd: spaceBelow }}>
      <button
        type="button" className="reflow-link" onClick={open}
        aria-label={isPage ? `Enlarge page ${number}` : `View original page ${number}`}
      >
        {isPage ? 'Enlarge page' : 'View original page'}
      </button>
    </div>
  );
}

function SideAction({ block }: { block: RegionBlock }) {
  const open = useViewOriginal(block);
  const label = `View original page ${sourceNumber(block)}`;
  return (
    <button
      type="button" className="reflow-link reflow-side-action" style={{ inlineSize: regionActionSize }}
      aria-label={label} title={label} onClick={open}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M5.5 8h5M5.5 11h5" />
      </svg>
    </button>
  );
}

function RegionPicture({ block, size }: { block: RegionBlock; size: CropSize }) {
  const source = useContext(SourceContext);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'pending' | 'ready' | 'error'>('pending');
  const open = useViewOriginal(block);
  const span = block.sources[0];
  const { width, height } = size;

  useEffect(() => {
    if (!canvas.current || !source || !span) return;
    const controller = new AbortController();
    renderCrop(source.pdf, span.pageIndex, span.bbox, canvas.current, width, controller.signal)
      .then(() => { if (!controller.signal.aborted) setState('ready'); })
      .catch(() => { if (!controller.signal.aborted) setState('error'); });
    return () => controller.abort();
  }, [source, span, width]);

  return (
    <>
      {/* A larger target for the button beside or below, which is the way in for keyboards and screen readers. */}
      <div
        className="reflow-crop" data-kind={block.kind} style={{ inlineSize: width, blockSize: height }}
        onClick={() => { if (window.getSelection()?.isCollapsed !== false) open(); }}
      >
        {source && (
          <canvas
            ref={canvas} role="img" hidden={state === 'error'}
            aria-label={`${regionNames[block.kind]} from PDF page ${sourceNumber(block)}, shown as a picture`}
          />
        )}
        {state === 'error' && <p role="alert">This picture could not be drawn.</p>}
      </div>
      {block.extractedText.trim() && (
        <p className="reflow-hidden">Text found in this picture: {block.extractedText}</p>
      )}
    </>
  );
}

function textClass(blocks: readonly Block[], index: number, block: TextBlock, fragment: Fragment, { startNotices, notices, apart }: BookFacts) {
  const previous = blocks[index - 1];
  const names = [`reflow-${block.type}`];
  if (block.type === 'heading') names.push(`reflow-level-${block.level}`);
  if (block.type === 'heading' && previous?.type === 'heading') names.push('reflow-after-heading');
  if (block.type === 'heading' && blocks[index + 1]?.type === 'heading') names.push('reflow-before-heading');
  if (block.type !== 'heading' && previous?.type === 'heading') names.push('reflow-headed');
  if (block.type === 'caption' && previous?.type === 'region') names.push('reflow-under-picture');
  // A picture with a notice has its link above that, so the notice ends without the room of a link.
  const endsWithNotice = notices.has(index - 1) && previous?.type === 'region' && !marksLoss(blocks, index - 1);
  if (!endsWithNotice && (previous?.type === 'region' || pictureAbove(blocks, index - 1) || notices.has(index - 1))) names.push('reflow-after-region');
  const hasPicture = leadingPictures(block).length > 0;
  if (hasPicture) names.push('reflow-hanging');
  if (block.type === 'paragraph' && previous?.type === 'paragraph' && !apart.has(index)) names.push(hasPicture ? 'reflow-next-item' : 'reflow-indented');
  if (block.type === 'listItem' && previous?.type === 'listItem' && !apart.has(index)) names.push('reflow-next-item');
  // The source drew the bullet as a shape.
  if (block.type === 'listItem' && markerLength(block.text) === 0 && !hasPicture) names.push('reflow-unmarked');
  if (startNotices.has(index)) names.push('reflow-noted');
  if (!fragment.isStart) names.push('reflow-continued');
  return names.join(' ');
}

/** Letters in the longest word that can only be broken by splitting it. Scripts without spaces break anywhere. */
function longestWord(text: string) {
  let longest = 0;
  for (const [word] of text.matchAll(/[\p{L}\p{M}\p{N}'’]+/gu)) {
    if (word.length > longest && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(word)) longest = word.length;
  }
  return longest;
}

/** Screen readers name the kind of element differently or not at all, so the notice says itself that it is not the book. */
const noticeName = 'Notice from the reader, not part of the book';

/** Stands before the text of a page that may be wrong. */
function StartNotice({ notices, fragment: { blockIndex, notice, above, below } }: { notices: readonly PageNotice[]; fragment: Fragment }) {
  const source = useContext(SourceContext);
  const [first] = notices;
  if (!first) return null;
  if (notice === 'compact') {
    return (
      <div className="reflow-notice reflow-start-notice" data-notice={blockIndex} role="note" aria-label={noticeName} style={{ paddingBlock: `${above}px ${below}px` }}>
        <p className="reflow-hidden">{notices.map(({ text }) => text).join(' ')}</p>
        <button type="button" className="reflow-link" style={{ blockSize: regionActionSize }} onClick={() => source?.viewOriginal(first.pageIndex, false)}>
          Text may be wrong. View original page {first.pageIndex + 1}
        </button>
      </div>
    );
  }
  return (
    <div data-notice={blockIndex} className="reflow-start-notice" style={{ paddingBlockStart: above }}>
      <Notice notices={notices} linked={null} spaceBelow={below} />
    </div>
  );
}

/** Says at the place itself that something is missing there. Not part of the text, so it cannot be selected or copied. */
function Notice({ notices, linked, spaceBelow }: {
  notices: readonly PageNotice[];
  /** The picture above it already has a link to its page. */
  linked: RegionBlock | null;
  spaceBelow: number;
}) {
  const source = useContext(SourceContext);
  return (
    <div className="reflow-notice" role="note" aria-label={noticeName} style={{ paddingBlockEnd: `calc(.5em + ${spaceBelow}px)` }}>
      {notices.map(({ pageIndex, text }) => (
        <div key={pageIndex}>
          <p>{text}</p>
          {pageIndex !== linked?.sources[0]?.pageIndex && (
            <button type="button" className="reflow-link" onClick={() => source?.viewOriginal(pageIndex, false)}>
              View original page {pageIndex + 1}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function BlockFragment({ blocks, fragment, area, highlights, onHighlight }: {
  blocks: readonly Block[];
  fragment: Fragment;
  area: ContentArea;
  highlights: readonly BlockHighlight[];
  onHighlight: ((id: string, element: HTMLElement) => void) | undefined;
}) {
  const { blockIndex: index, start, end, above, below } = fragment;
  const block = blocks[index];
  const facts = useContext(FactsContext);
  const { pageSizes: pages } = facts;
  if (!block) return null;
  const notices = fragment.isEnd ? facts.notices.get(index) : undefined;
  if (block.type === 'region' && notices && marksLoss(blocks, index)) {
    return (
      <div data-block-index={index} data-region-id={block.id} className="reflow-region" style={{ paddingBlockStart: above }}>
        <Notice notices={notices} linked={null} spaceBelow={below} />
      </div>
    );
  }
  if (block.type === 'region') {
    const span = block.sources[0];
    const isBeside = hasActionBeside(block, pages);
    const size = cropSize(
      span?.bbox ?? [0, 0, 1, 1], span && pages.get(span.pageIndex),
      area.width - (isBeside ? regionActionSize : 0),
      Math.max(1, area.height - (isBeside ? 0 : regionActionSize) - captionRoom(blocks, index, area)
        - (notices ? noticeRoom : 0) - startNoticeRoom(blocks, index, area, facts.startNotices)),
    );
    const names = ['reflow-region'];
    if (blocks[index - 1]?.type === 'caption' && !pictureAbove(blocks, index - 1)) names.push('reflow-under-caption');
    if (blocks[index - 1]?.type === 'heading') names.push('reflow-headed');
    if (facts.startNotices.has(index)) names.push('reflow-noted');
    return (
      <>
        <div
          data-block-index={index} data-region-id={block.id} data-action={isBeside ? 'beside' : 'below'} className={names.join(' ')}
          style={{ paddingBlock: `${above}px ${notices ? 0 : below}px` }}
        >
          <RegionPicture block={block} size={size} />
          {isBeside && <SideAction block={block} />}
          {!isBeside && blocks[index + 1]?.type !== 'caption' && <RegionAction block={block} spaceBelow={0} />}
        </div>
        {notices && <Notice notices={notices} linked={block} spaceBelow={below} />}
      </>
    );
  }

  const picture = fragment.isEnd ? pictureAbove(blocks, index) : null;
  const action = picture && !hasActionBeside(picture, pages) ? picture : null;
  const isHeading = block.type === 'heading';
  const marker = markerWidth(block, pages);
  const notice = notices && <Notice notices={notices} linked={action} spaceBelow={below} />;
  const text = {
    'data-block-index': index,
    'data-block-id': block.id,
    'data-start': start,
    'data-end': end,
    className: textClass(blocks, index, block, fragment, facts),
    style: {
      ...(above > 0 ? { '--above': `${above}px` } : {}),
      ...(below > 0 && !action && !notice ? { '--below': `${below}px` } : {}),
      ...(isHeading ? { '--longest': Math.max(1, longestWord(block.text)) } : {}),
      ...(marker > 0 ? { '--marker': `${marker}em` } : {}),
    } as CSSProperties,
  };
  const content = <TextFragment block={block} fragment={fragment} highlights={highlights} onHighlight={onHighlight} />;
  if (isHeading) {
    // The lab already uses levels 1 to 3 for the app, the view and the book.
    const Heading = (['h4', 'h5', 'h6'] as const)[block.level - 1] ?? 'h6';
    return <><Heading {...text}>{content}</Heading>{notice}</>;
  }
  if (block.type === 'listItem') return <><li {...text}>{content}</li>{notice && <li className="reflow-notice-item">{notice}</li>}</>;
  return (
    <>
      <p {...text}>{content}</p>
      {action && <RegionAction block={action} spaceBelow={notice ? 0 : below} />}
      {notice}
    </>
  );
}

const noHighlights: readonly BlockHighlight[] = [];

/** Used both on screen and for measuring, so measured and shown lines are the same. */
export const PageContent = memo(function PageContent({ blocks, fragments, area, highlights, onHighlight }: {
  blocks: readonly Block[];
  fragments: readonly Fragment[];
  area: ContentArea;
  highlights?: ReadonlyMap<string, readonly BlockHighlight[]>;
  onHighlight?: (id: string, element: HTMLElement) => void;
}) {
  const { startNotices } = useContext(FactsContext);
  const content: ReactNode[] = [];
  let list: ReactNode[] = [];
  const closeList = (key: number) => {
    if (list.length > 0) content.push(<ul key={`list-${key}`}>{list}</ul>);
    list = [];
  };
  for (const fragment of fragments) {
    const block = blocks[fragment.blockIndex];
    if (!block) continue;
    if (fragment.notice) {
      closeList(fragment.blockIndex);
      content.push(<StartNotice key={`notice-${fragment.blockIndex}`} notices={startNotices.get(fragment.blockIndex) ?? []} fragment={fragment} />);
      continue;
    }
    const element = (
      <BlockFragment
        key={`${fragment.blockIndex}:${fragment.start}`} blocks={blocks} fragment={fragment} area={area}
        highlights={highlights?.get(block.id) ?? noHighlights} onHighlight={onHighlight}
      />
    );
    if (block.type === 'listItem') {
      list.push(element);
    } else {
      closeList(fragment.blockIndex);
      content.push(element);
    }
  }
  closeList(blocks.length);
  return content;
});
