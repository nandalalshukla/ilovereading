import type { TextRange } from '../document/model';
import { wordRanges } from './locator';
import { textNodeAt } from './text-lines';

/** Text on pages the reader can see. Pages waiting for a turn are inert. */
export function visibleText(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('[data-block-id]')].filter((element) => !element.closest('[inert]'));
}

function fragmentOf(element: HTMLElement) {
  return {
    blockId: element.dataset.blockId ?? '',
    start: Number(element.dataset.start),
    end: Number(element.dataset.end),
  };
}

/** Rendered text nodes hold the block text unchanged, so string length is the UTF-16 offset. */
export function rangesFromDom(root: HTMLElement, selection: Range): TextRange[] {
  const ranges: TextRange[] = [];
  for (const element of visibleText(root)) {
    if (!selection.intersectsNode(element)) continue;
    const { blockId, start, end } = fragmentOf(element);
    const content = document.createRange();
    content.selectNodeContents(element);
    const lengthBefore = (node: Node, offset: number) => {
      const before = document.createRange();
      before.setStart(element, 0);
      before.setEnd(node, offset);
      return before.toString().length;
    };
    const from = selection.compareBoundaryPoints(Range.START_TO_START, content) > 0
      ? start + lengthBefore(selection.startContainer, selection.startOffset) : start;
    const to = selection.compareBoundaryPoints(Range.END_TO_END, content) < 0
      ? start + lengthBefore(selection.endContainer, selection.endOffset) : end;
    if (to > from) ranges.push({ blockId, start: from, end: to });
  }
  return ranges;
}

function domPoint(root: HTMLElement, blockId: string, offset: number, isEnd: boolean) {
  for (const element of visibleText(root)) {
    const { blockId: id, start, end } = fragmentOf(element);
    if (id === blockId && (isEnd ? offset > start && offset <= end : offset >= start && offset < end)) {
      return textNodeAt(element, offset - start);
    }
  }
  return null;
}

export function domFromRange(root: HTMLElement, range: TextRange, last = range): Range | null {
  const from = domPoint(root, range.blockId, range.start, false);
  const to = domPoint(root, last.blockId, last.end, true);
  if (!from || !to) return null;
  const result = document.createRange();
  result.setStart(from.node, from.offset);
  result.setEnd(to.node, to.offset);
  return result;
}

/** Words currently on screen, for selecting without a pointer. */
export function visibleWords(root: HTMLElement): TextRange[] {
  return visibleText(root).flatMap((element) => {
    const { blockId, start } = fragmentOf(element);
    return wordRanges(element.textContent, 0, element.textContent.length)
      .map((word) => ({ blockId, start: word.start + start, end: word.end + start }));
  });
}

/** Closest word on the line above or below. */
export function wordOnNextLine(root: HTMLElement, words: readonly TextRange[], from: number, direction: 1 | -1) {
  const box = (index: number) => {
    const word = words[index];
    return word && domFromRange(root, word)?.getBoundingClientRect();
  };
  const origin = box(from);
  if (!origin) return from;
  const centre = (origin.left + origin.right) / 2;
  let best = from;
  let bestDistance = Infinity;
  let lineTop: number | null = null;
  for (let index = from + direction; index >= 0 && index < words.length; index += direction) {
    const rect = box(index);
    if (!rect || Math.abs(rect.top - origin.top) < origin.height / 2) continue;
    if (lineTop !== null && Math.abs(rect.top - lineTop) > origin.height / 2) break;
    lineTop = rect.top;
    const distance = Math.abs((rect.left + rect.right) / 2 - centre);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}
