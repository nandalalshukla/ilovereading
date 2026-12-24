import { createContext, Fragment as Group, memo, useContext, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Block, InlineStyle, RegionBlock, TextBlock, TextRange } from '../document/model';
import { markerLength, pictureAbove, splitByHighlights, splitByStyles } from './paginate';
import type { Fragment } from './paginate';
import { cropSize, isLowPicture, regionActionSize } from './source-geometry';
import type { CropSize, SourcePageSize } from './source-geometry';
import { renderCrop } from './source-render';

export type BlockHighlight = { id: string; range: TextRange };

export type PageSource = {
  pdf: PDFDocumentProxy;
  pages: ReadonlyMap<number, SourcePageSize>;
  viewOriginal: (pageIndex: number, isLarge: boolean) => void;
};

/** Absent while measuring, when pictures only need to hold their space. */
export const SourceContext = createContext<PageSource | null>(null);

export type ContentArea = { width: number; height: number };

const regionNames: Record<RegionBlock['kind'], string> = {
  figure: 'Figure',
  table: 'Table',
  equation: 'Equation',
  unknown: 'Part of the page',
  page: 'Whole page',
};

const sourceNumber = (block: RegionBlock) => (block.sources[0]?.pageIndex ?? 0) + 1;

type PageSizes = ReadonlyMap<number, SourcePageSize>;

/** A picture as low as a line of text has its action beside it, so that it does not get a second line below. */
function hasActionBeside(block: RegionBlock, pages: PageSizes) {
  const span = block.sources[0];
  return block.kind === 'equation' || (span !== undefined && isLowPicture(span.bbox, pages.get(span.pageIndex)));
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

function textClass(blocks: readonly Block[], index: number, block: TextBlock, fragment: Fragment, pages: PageSizes) {
  const previous = blocks[index - 1];
  const names = [`reflow-${block.type}`];
  if (block.type === 'heading') names.push(`reflow-level-${block.level}`);
  if (block.type === 'heading' && previous?.type === 'heading') names.push('reflow-after-heading');
  if (block.type === 'heading' && blocks[index + 1]?.type === 'heading') names.push('reflow-before-heading');
  if (block.type !== 'heading' && previous?.type === 'heading') names.push('reflow-headed');
  if (block.type === 'caption' && previous?.type === 'region') names.push('reflow-under-picture');
  if (previous?.type === 'region' || pictureAbove(blocks, index - 1)) names.push('reflow-after-region');
  if (block.type === 'paragraph' && previous?.type === 'paragraph') names.push('reflow-indented');
  if (block.type === 'listItem' && previous?.type === 'listItem') names.push('reflow-next-item');
  // The source may draw a bullet as a shape. A check box is shown as a low picture before its text instead.
  const isShownAbove = previous?.type === 'region' && hasActionBeside(previous, pages);
  if (block.type === 'listItem' && markerLength(block.text) === 0 && !isShownAbove) names.push('reflow-unmarked');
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

/** Room for a bullet or number, in em. Short ones share a width, so items 9 and 10 line up. */
const markerWidth = (marker: string) => (
  /^[^\p{L}\p{N}([]/u.test(marker) ? 1.1 : Math.max(2, marker.trimEnd().length * 0.55 + 0.4)
);

const styleElements = { superscript: 'sup', subscript: 'sub', strike: 's' } as const;

/** Styles nest around text that is itself unchanged, because selections and highlights count its characters. */
function StyledText({ text, start, end, styles }: { text: string; start: number; end: number; styles: readonly InlineStyle[] | undefined }) {
  if (!styles?.some((style) => style.start < end && style.end > start)) return text.slice(start, end);
  return splitByStyles(text, start, end, styles).map((part) => (
    <Group key={part.start}>
      {part.kinds.reduce<ReactNode>((content, kind) => {
        const Element = styleElements[kind];
        return <Element>{content}</Element>;
      }, part.text)}
    </Group>
  ));
}

function TextFragment({ block, fragment, highlights, onHighlight }: {
  block: TextBlock;
  fragment: Fragment;
  highlights: readonly BlockHighlight[];
  onHighlight: ((id: string, element: HTMLElement) => void) | undefined;
}) {
  const range = (from: number, to: number) => {
    if (highlights.length === 0) return <StyledText text={block.text} start={from} end={to} styles={block.styles} />;
    return splitByHighlights(block.text, from, to, highlights).map((part) => {
      const id = part.highlightIds.at(-1);
      const text = <StyledText key={part.start} text={block.text} start={part.start} end={part.start + part.text.length} styles={block.styles} />;
      return id === undefined ? text : (
        <mark
          key={part.start} data-highlight-id={id}
          onClick={(event) => {
            if (window.getSelection()?.isCollapsed !== false) onHighlight?.(id, event.currentTarget);
          }}
        >
          {text}
        </mark>
      );
    });
  };
  const { start, end } = fragment;
  const marker = block.type === 'listItem' && start === 0 ? Math.min(markerLength(block.text), end) : 0;
  if (marker === 0) return range(start, end);
  return <><span className="reflow-marker">{range(0, marker)}</span>{range(marker, end)}</>;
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
  const pages = useContext(PageSizeContext);
  if (!block) return null;
  if (block.type === 'region') {
    const span = block.sources[0];
    const isBeside = hasActionBeside(block, pages);
    const size = cropSize(
      span?.bbox ?? [0, 0, 1, 1], span && pages.get(span.pageIndex),
      area.width - (isBeside ? regionActionSize : 0),
      area.height - (isBeside ? 0 : regionActionSize) - captionRoom(blocks, index, area),
    );
    const names = ['reflow-region'];
    if (blocks[index - 1]?.type === 'caption' && !pictureAbove(blocks, index - 1)) names.push('reflow-under-caption');
    if (blocks[index - 1]?.type === 'heading') names.push('reflow-headed');
    if (isBeside && blocks[index + 1]?.type === 'listItem') names.push('reflow-check-box');
    return (
      <div
        data-block-index={index} data-region-id={block.id} data-action={isBeside ? 'beside' : 'below'} className={names.join(' ')}
        style={{ paddingBlock: `${above}px ${below}px` }}
      >
        <RegionPicture block={block} size={size} />
        {isBeside && <SideAction block={block} />}
        {!isBeside && blocks[index + 1]?.type !== 'caption' && <RegionAction block={block} spaceBelow={0} />}
      </div>
    );
  }

  const picture = fragment.isEnd ? pictureAbove(blocks, index) : null;
  const action = picture && !hasActionBeside(picture, pages) ? picture : null;
  const isHeading = block.type === 'heading';
  const marker = block.type === 'listItem' ? block.text.slice(0, markerLength(block.text)) : '';
  const text = {
    'data-block-index': index,
    'data-block-id': block.id,
    'data-start': start,
    'data-end': end,
    className: textClass(blocks, index, block, fragment, pages),
    style: {
      ...(above > 0 ? { '--above': `${above}px` } : {}),
      ...(below > 0 && !action ? { '--below': `${below}px` } : {}),
      ...(isHeading ? { '--longest': Math.max(1, longestWord(block.text)) } : {}),
      ...(marker ? { '--marker': `${markerWidth(marker)}em` } : {}),
    } as CSSProperties,
  };
  const content = <TextFragment block={block} fragment={fragment} highlights={highlights} onHighlight={onHighlight} />;
  if (isHeading) {
    // The lab already uses levels 1 to 3 for the app, the view and the book.
    const Heading = (['h4', 'h5', 'h6'] as const)[block.level - 1] ?? 'h6';
    return <Heading {...text}>{content}</Heading>;
  }
  if (block.type === 'listItem') return <li {...text}>{content}</li>;
  return (
    <>
      <p {...text}>{content}</p>
      {action && <RegionAction block={action} spaceBelow={below} />}
    </>
  );
}

export const PageSizeContext = createContext<ReadonlyMap<number, SourcePageSize>>(new Map());

const noHighlights: readonly BlockHighlight[] = [];

/** Used both on screen and for measuring, so measured and shown lines are the same. */
export const PageContent = memo(function PageContent({ blocks, fragments, area, highlights, onHighlight }: {
  blocks: readonly Block[];
  fragments: readonly Fragment[];
  area: ContentArea;
  highlights?: ReadonlyMap<string, readonly BlockHighlight[]>;
  onHighlight?: (id: string, element: HTMLElement) => void;
}) {
  const content: ReactNode[] = [];
  let list: ReactNode[] = [];
  const closeList = (key: number) => {
    if (list.length > 0) content.push(<ul key={`list-${key}`}>{list}</ul>);
    list = [];
  };
  for (const fragment of fragments) {
    const block = blocks[fragment.blockIndex];
    if (!block) continue;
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
