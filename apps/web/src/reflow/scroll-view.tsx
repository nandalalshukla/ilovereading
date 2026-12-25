import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import type { BookLayout } from './layout-document';
import { pageAt } from './paginate';
import { offsetBelow, textNodeAt } from './text-lines';

export type Place = { blockIndex: number; offset: number };
export type ScrollHandle = {
  scrollByScreen: (direction: 1 | -1) => void;
  scrollByLine: (direction: 1 | -1) => void;
  scrollToEnd: (end: 'first' | 'last') => void;
};

const overscan = 1;

function chunkAt(offsets: readonly number[], top: number) {
  let low = 0;
  let high = offsets.length - 2;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (offsets[middle]! <= top) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

export function ScrollView({ layout, place, onPlace, renderPage, ref }: {
  layout: BookLayout;
  /** Where to start. Later changes come from scrolling and do not move the view. */
  place: Place;
  onPlace: (place: Place, share: number) => void;
  renderPage: (page: number) => ReactNode;
  ref: Ref<ScrollHandle>;
}) {
  const { pages, offsets, geometry } = layout;
  const scroller = useRef<HTMLDivElement>(null);
  const [start] = useState(place);
  const startChunk = pageAt(pages, start.blockIndex, start.offset);
  const [shown, setShown] = useState({ first: startChunk - overscan, last: startChunk + overscan + 1 });
  const settledTop = useRef<number | null>(null);
  const lastTop = useRef(0);

  useImperativeHandle(ref, () => ({
    scrollByScreen(direction) {
      const element = scroller.current;
      element?.scrollBy({ top: direction * element.clientHeight * 0.88 });
    },
    scrollByLine(direction) {
      scroller.current?.scrollBy({ top: direction * geometry.line * 2 });
    },
    scrollToEnd(end) {
      const element = scroller.current;
      element?.scrollTo({ top: end === 'first' ? 0 : element.scrollHeight });
    },
  }));

  useLayoutEffect(() => {
    const element = scroller.current;
    const block = element?.querySelector<HTMLElement>(`[data-block-index="${start.blockIndex}"]`);
    if (!element || !block) return;
    const isFirst = start.blockIndex === 0 && start.offset === 0;
    // Who starts at a block has not seen the notice before it.
    const notice = start.offset === 0 ? element.querySelector(`[data-notice="${start.blockIndex}"]`) : null;
    let top = (notice ?? block).getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    if (start.offset > 0) top += lineTop(block, start.offset);
    element.scrollTop = isFirst ? 0 : top - geometry.marginTop / 2;
    settledTop.current = element.scrollTop;
    lastTop.current = element.scrollTop;
  }, [start, geometry]);

  // Some browsers forget how far a hidden element was scrolled.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let wasHidden = false;
    const observer = new ResizeObserver(() => {
      const isHidden = element.clientHeight === 0;
      if (wasHidden && !isHidden) element.scrollTop = lastTop.current;
      wasHidden = isHidden;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function report(element: HTMLElement) {
    // Restoring the position also fires a scroll event, and must not redefine the position.
    if (settledTop.current !== null && Math.abs(settledTop.current - element.scrollTop) < 2) return;
    settledTop.current = null;
    const edge = element.getBoundingClientRect().top + geometry.marginTop / 2;
    const reach = element.scrollHeight - element.clientHeight;
    for (const block of element.querySelectorAll<HTMLElement>('[data-block-index]')) {
      const box = block.getBoundingClientRect();
      if (box.bottom <= edge + 4) continue;
      const blockIndex = Number(block.dataset.blockIndex);
      const isCut = block.dataset.blockId !== undefined && box.top < edge;
      const offset = isCut ? offsetBelow(block, edge - box.top) : 0;
      onPlace({ blockIndex, offset }, reach > 0 ? element.scrollTop / reach : 1);
      return;
    }
  }

  // A long jump lands on pages that are mounted only after this render.
  useLayoutEffect(() => { if (scroller.current) report(scroller.current); }, [shown]);

  const visible = pages.slice(Math.max(0, shown.first), shown.last + 1);
  const firstShown = Math.max(0, shown.first);

  return (
    <div
      ref={scroller} className="reflow-scroller" tabIndex={-1}
      onScroll={(event) => {
        const element = event.currentTarget;
        if (element.clientHeight === 0) return;
        lastTop.current = element.scrollTop;
        const top = element.scrollTop - geometry.marginTop;
        const first = chunkAt(offsets, top) - overscan;
        const last = chunkAt(offsets, top + element.clientHeight) + overscan;
        setShown((previous) => (previous.first === first && previous.last === last ? previous : { first, last }));
        report(element);
      }}
    >
      <div
        className="reflow-sheet"
        style={{
          inlineSize: geometry.pageWidth,
          blockSize: offsets.at(-1)! + geometry.marginTop + geometry.marginBottom,
        }}
      >
        {visible.map((page, index) => {
          const number = firstShown + index;
          return (
            <div
              key={number} className="reflow-chunk reflow-text"
              style={{
                insetBlockStart: offsets[number]! + geometry.marginTop,
                insetInline: geometry.marginInline,
              }}
            >
              {renderPage(number)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function lineTop(element: HTMLElement, offset: number) {
  const point = textNodeAt(element, offset);
  if (!point) return 0;
  const range = document.createRange();
  range.setStart(point.node, point.offset);
  range.setEnd(point.node, Math.min(point.offset + 1, point.node.length));
  return range.getBoundingClientRect().top - element.getBoundingClientRect().top;
}
