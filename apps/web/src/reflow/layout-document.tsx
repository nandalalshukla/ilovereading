import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { isTextBlock } from '../document/model';
import type { ReflowDocument } from '../document/model';
import { FactsContext } from './book-context';
import type { BookFacts } from './book-facts';
import { PageContent } from './page-content';
import { chapterStarts, createChunker, createPaginator, joinsNext, keepsWithNext, marksLoss, wholeBlock } from './paginate';
import type { BookPage, Fragment } from './paginate';
import { typography } from './settings';
import type { Geometry, ReaderSettings } from './settings';
import { regionActionSize } from './source-geometry';
import { evenLines, measureLines, offsetBelow } from './text-lines';

export type BookLayout = {
  /** New for every layout, because page elements are not reused between layouts. */
  id: number;
  pages: BookPage[];
  /** Top of each page in the scrolling view, plus the total height. */
  offsets: number[];
  geometry: Geometry;
  settings: ReaderSettings;
};

let layoutCount = 0;

/** About one frame of work before the browser gets a turn. */
const batchCharacters = 12_000;

const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** A picture's link after its caption, and notices, stay on the same page as the end of the block. */
function heightBelow(element: Element) {
  let height = 0;
  for (let next = element.nextElementSibling; next && !next.matches('ul, [data-block-index], [data-notice]'); next = next.nextElementSibling) {
    height += next.getBoundingClientRect().height;
  }
  return height;
}

/** Measures real rendered blocks in a hidden column and cuts them into pages. */
export async function layoutDocument({ document: book, host, geometry, settings, facts, signal }: {
  document: ReflowDocument;
  host: HTMLElement;
  geometry: Geometry;
  settings: ReaderSettings;
  facts: BookFacts;
  signal: AbortSignal;
}): Promise<BookLayout> {
  const started = performance.now();
  await document.fonts.ready;
  signal.throwIfAborted();
  const { blocks } = book;
  const area = { width: geometry.contentWidth, height: geometry.contentHeight };
  const paginator = geometry.mode === 'scroll'
    ? createChunker(geometry.pageHeight)
    : createPaginator(geometry.contentHeight, geometry.line);
  const starts = chapterStarts(blocks);
  const isMark = (index: number) => marksLoss(blocks, index);
  const holdsMark = (index: number) => isMark(index + 1) && (isMark(index) || isTextBlock(blocks[index]!));
  /** A mark that no running text holds, because it follows a picture or a heading, stays with the text below. */
  const staysWithNext = (index: number) => keepsWithNext(blocks, index)
    || (isMark(index) && index < blocks.length - 1 && !['paragraph', 'listItem', 'caption'].includes(blocks[index - 1]?.type ?? ''));

  const column = document.createElement('div');
  column.className = 'reflow-measure reflow-text';
  column.setAttribute('aria-hidden', 'true');
  column.style.inlineSize = `${area.width}px`;
  for (const [name, value] of Object.entries(typography(settings, geometry))) column.style.setProperty(name, value);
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
      // A batch never ends on a block that is placed only once the next one is measured.
      while (next < blocks.length && (characters < batchCharacters || staysWithNext(next - 1) || holdsMark(next - 1))) {
        const block = blocks[next]!;
        const length = isTextBlock(block) ? block.text.length : 0;
        fragments.push(...wholeBlock(blocks, next, facts));
        characters += length + 40;
        next += 1;
      }
      flushSync(() => root.render(
        <FactsContext value={facts}>
          <div key={next}><PageContent blocks={blocks} fragments={fragments} area={area} /></div>
        </FactsContext>,
      ));
      // A hidden reader has no sizes to measure. It is laid out when it is shown again.
      if (column.getClientRects().length === 0) throw new DOMException('The reader is hidden.', 'AbortError');
      const elements = [...column.querySelectorAll<HTMLElement>('[data-block-index], [data-notice]')];
      elements.forEach((element, index) => {
        const { blockIndex, end, notice } = fragments[index]!;
        const block = blocks[blockIndex]!;
        const textHeight = element.getBoundingClientRect().height;
        const height = textHeight + heightBelow(element);
        const gap = parseFloat(getComputedStyle(element).marginTop) || 0;
        const startsPage = starts.has(blockIndex);
        if (notice) {
          paginator.add({
            blockIndex, gap, height: textHeight, length: 0, keepWithNext: true, joinsNext: false, startsPage, lines: null, offsetAtLine: () => 0,
            notice: { compactHeight: regionActionSize },
          });
          return;
        }
        let lines: number[] | undefined;
        const measuredLines = () => {
          if (lines) return lines;
          const isBody = block.type === 'paragraph' || block.type === 'listItem';
          lines = (isBody ? evenLines(textHeight, geometry.line) : null) ?? measureLines(element);
          if (lines.length > 0) lines[lines.length - 1] = height;
          return lines;
        };
        paginator.add({
          blockIndex,
          gap,
          height,
          length: end,
          keepWithNext: staysWithNext(blockIndex) && !starts.has(blockIndex + 1),
          holdsNext: holdsMark(blockIndex),
          joinsNext: joinsNext(blocks, blockIndex) && !starts.has(blockIndex + 1),
          startsPage,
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
  // Wall time, time spent laying out, and the longest stretch without yielding.
  performance.measure('reflow-layout', {
    start: started,
    end: started + total,
    detail: { pages: pages.length, blocks: blocks.length, busy, longest },
  });
  layoutCount += 1;
  return { id: layoutCount, pages, offsets, geometry, settings };
}
