import { createContext, memo, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Block, RegionBlock, TextBlock, TextRange } from '../document/model';
import { splitByHighlights } from './paginate';
import type { Fragment } from './paginate';
import { cropSize, regionActionHeight } from './source-geometry';
import type { CropSize, SourcePageSize } from './source-geometry';
import { renderCrop } from './source-render';

export type BlockHighlight = { id: string; range: TextRange };

export type PageSource = {
  pdf: PDFDocumentProxy;
  pages: ReadonlyMap<number, SourcePageSize>;
  viewOriginal: (pageIndex: number) => void;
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

function captionRoom(blocks: readonly Block[], index: number, area: ContentArea) {
  const captioned = [blocks[index - 1], blocks[index + 1]].some((block) => block?.type === 'caption');
  const headed = blocks[index - 1]?.type === 'heading';
  return captioned || headed ? area.height * 0.25 : 0;
}

function Region({ block, size }: { block: RegionBlock; size: CropSize }) {
  const source = useContext(SourceContext);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'pending' | 'ready' | 'error'>('pending');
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

  const pageNumber = (span?.pageIndex ?? 0) + 1;
  const name = `${regionNames[block.kind]} from PDF page ${pageNumber}`;
  return (
    <>
      <div className="reflow-crop" data-kind={block.kind} style={{ inlineSize: width, blockSize: height }}>
        {source && (
          <canvas ref={canvas} role="img" aria-label={`${name}, shown as a picture`} hidden={state === 'error'} />
        )}
        {state === 'error' && <p role="alert">This picture could not be drawn.</p>}
      </div>
      {block.extractedText.trim() && (
        <p className="reflow-hidden">Text found in this picture: {block.extractedText}</p>
      )}
      <div className="reflow-region-action" style={{ blockSize: regionActionHeight }}>
        <button
          type="button" className="reflow-link" disabled={!span}
          aria-label={`View original page ${pageNumber}`}
          onClick={() => { if (span) source?.viewOriginal(span.pageIndex); }}
        >
          View original page
        </button>
      </div>
    </>
  );
}

function textClass(block: TextBlock, fragment: Fragment, previous: Block | undefined) {
  const names = [`reflow-${block.type}`];
  if (block.type === 'heading') names.push(`reflow-level-${block.level}`);
  if (block.type === 'heading' && previous?.type === 'heading') names.push('reflow-after-heading');
  if (previous?.type === 'region') names.push('reflow-after-region');
  if (block.type === 'paragraph' && previous?.type === 'paragraph') names.push('reflow-indented');
  if (block.type === 'listItem' && previous?.type === 'listItem') names.push('reflow-next-item');
  if (block.type === 'listItem' && /^[^\p{L}\p{N}]\s/u.test(block.text)) names.push('reflow-bullet');
  if (!fragment.isStart) names.push('reflow-continued');
  return names.join(' ');
}

function BlockFragment({ blocks, fragment, area, highlights, onHighlight }: {
  blocks: readonly Block[];
  fragment: Fragment;
  area: ContentArea;
  highlights: readonly BlockHighlight[];
  onHighlight: ((id: string, element: HTMLElement) => void) | undefined;
}) {
  const block = blocks[fragment.blockIndex];
  const pages = useContext(PageSizeContext);
  if (!block) return null;
  const position = { 'data-block-index': fragment.blockIndex };
  if (block.type === 'region') {
    const span = block.sources[0];
    const maxHeight = area.height - regionActionHeight - captionRoom(blocks, fragment.blockIndex, area);
    const size = cropSize(span?.bbox ?? [0, 0, 1, 1], span && pages.get(span.pageIndex), area.width, maxHeight);
    return (
      <div {...position} data-region-id={block.id} className="reflow-region">
        <Region block={block} size={size} />
      </div>
    );
  }

  const { start, end } = fragment;
  const text = {
    ...position,
    'data-block-id': block.id,
    'data-start': start,
    'data-end': end,
    className: textClass(block, fragment, blocks[fragment.blockIndex - 1]),
  };
  const parts = highlights.length === 0
    ? block.text.slice(start, end)
    : splitByHighlights(block.text, start, end, highlights).map((part) => {
      const id = part.highlightIds.at(-1);
      return id === undefined ? part.text : (
        <mark
          key={part.start} data-highlight-id={id}
          onClick={(event) => {
            if (window.getSelection()?.isCollapsed !== false) onHighlight?.(id, event.currentTarget);
          }}
        >
          {part.text}
        </mark>
      );
    });

  if (block.type === 'heading') {
    // The lab already uses levels 1 to 3 for the app, the view and the book.
    const Heading = (['h4', 'h5', 'h6'] as const)[block.level - 1] ?? 'h6';
    return <Heading {...text}>{parts}</Heading>;
  }
  return block.type === 'listItem' ? <li {...text}>{parts}</li> : <p {...text}>{parts}</p>;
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
