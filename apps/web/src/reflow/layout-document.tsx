import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { isTextBlock } from '../document/model';
import type { ReflowDocument } from '../document/model';
import { PageContent, PageSizeContext } from './page-content';
import { createChunker, createPaginator, keepsWithNext } from './paginate';
import type { BookPage, Fragment } from './paginate';
import type { Geometry, ReaderSettings } from './settings';
import type { SourcePageSize } from './source-geometry';
import { measureLines, offsetBelow } from './text-lines';

export type BookLayout = {
  /** New for every layout, because page elements are not reused between layouts. */
  id: number;
  pages: BookPage[];
  /** Top of each page in the scrolling view, plus the total height. */
  offsets: number[];
  geometry: Geometry;
  settings: ReaderSettings;
  /** Wall time, time spent laying out, and the longest stretch without yielding. */
  timing: { total: number; busy: number; longest: number };
};

let layoutCount = 0;

/** About one frame of work before the browser gets a turn. */
const batchCharacters = 12_000;

const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** Measures real rendered blocks in a hidden column and cuts them into pages. */
export async function layoutDocument({ document: book, host, geometry, settings, pageSizes, signal }: {
  document: ReflowDocument;
  /** Must carry the reader's typography styles. */
  host: HTMLElement;
  geometry: Geometry;
  settings: ReaderSettings;
  pageSizes: ReadonlyMap<number, SourcePageSize>;
  signal: AbortSignal;
}): Promise<BookLayout> {
  const started = performance.now();
  await document.fonts.ready;
  signal.throwIfAborted();
  const { blocks } = book;
  const area = { width: geometry.contentWidth, height: geometry.contentHeight };
  const paginator = geometry.mode === 'scroll'
    ? createChunker(geometry.pageHeight)
    : createPaginator(geometry.contentHeight);

  const column = document.createElement('div');
  column.className = 'reflow-measure reflow-text';
  column.setAttribute('aria-hidden', 'true');
  column.style.inlineSize = `${area.width}px`;
  host.append(column);
  const root = createRoot(column);
  let busy = 0;
  let longest = 0;

  try {
    let next = 0;
    while (next < blocks.length) {
      const batchStart = performance.now();
      const fragments: Fragment[] = [];
      let characters = 0;
      // A batch never ends on a heading, which is placed only once its text is measured.
      while (next < blocks.length && (characters < batchCharacters || keepsWithNext(blocks, next - 1))) {
        const block = blocks[next]!;
        const length = isTextBlock(block) ? block.text.length : 0;
        fragments.push({ blockIndex: next, start: 0, end: length, isStart: true, isEnd: true });
        characters += length + 40;
        next += 1;
      }
      flushSync(() => root.render(
        <PageSizeContext value={pageSizes}>
          <div key={next}><PageContent blocks={blocks} fragments={fragments} area={area} /></div>
        </PageSizeContext>,
      ));
      const elements = [...column.querySelectorAll<HTMLElement>('[data-block-index]')];
      elements.forEach((element, index) => {
        const { blockIndex, end } = fragments[index]!;
        let lines: number[] | undefined;
        const measuredLines = () => (lines ??= measureLines(element));
        paginator.add({
          blockIndex,
          gap: parseFloat(getComputedStyle(element).marginTop) || 0,
          height: element.getBoundingClientRect().height,
          length: end,
          keepWithNext: keepsWithNext(blocks, blockIndex),
          lines: end > 0 ? measuredLines : null,
          offsetAtLine: (line) => offsetBelow(element, measuredLines()[line - 1] ?? 0),
        });
      });
      const elapsed = performance.now() - batchStart;
      busy += elapsed;
      longest = Math.max(longest, elapsed);
      if (next < blocks.length) await nextTask();
      signal.throwIfAborted();
    }
  } finally {
    // React refuses to unmount a root while another root is rendering.
    setTimeout(() => root.unmount(), 0);
    column.remove();
  }

  const pages = paginator.finish();
  const offsets = [0];
  for (const page of pages) offsets.push(offsets.at(-1)! + page.height);
  const total = performance.now() - started;
  performance.measure('reflow-layout', {
    start: started,
    end: started + total,
    detail: { pages: pages.length, blocks: blocks.length, busy, longest },
  });
  layoutCount += 1;
  return { id: layoutCount, pages, offsets, geometry, settings, timing: { total, busy, longest } };
}
