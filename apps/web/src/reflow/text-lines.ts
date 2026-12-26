import { snapToGrapheme } from './locator';

type Line = { top: number; bottom: number };

/**
 * One range for all measuring. The browser updates every live range whenever a node is
 * removed, so a new range per line made laying out a long book take seconds.
 */
let sharedRange: Range | undefined;
const measuringRange = () => (sharedRange ??= document.createRange());

/** Client boxes of the rendered lines, in reading order. Works across highlight marks. */
function lineBoxes(element: HTMLElement): Line[] {
  const range = measuringRange();
  range.selectNodeContents(element);
  const lines: Line[] = [];
  for (const { top, bottom, height } of range.getClientRects()) {
    if (height === 0) continue;
    const last = lines.at(-1);
    if (last && (top + bottom) / 2 < last.bottom) {
      last.top = Math.min(last.top, top);
      last.bottom = Math.max(last.bottom, bottom);
    } else {
      lines.push({ top, bottom });
    }
  }
  return lines;
}

/**
 * Bottoms of the lines in body text, where every line has the same height. Null for anything else.
 * Raised or lowered characters have boxes of their own that would blur a measured boundary.
 */
export function evenLines(height: number, line: number) {
  const count = Math.round(height / line);
  if (Math.abs(count * line - height) > 0.5) return null;
  return Array.from({ length: count }, (_, index) => (index + 1) * line);
}

/** Lines are divided halfway between neighbours, because glyph boxes can be smaller or larger than the line. */
export function measureLines(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  const lines = lineBoxes(element);
  return lines.map((line, index) => {
    const next = lines[index + 1];
    return next ? (line.bottom + next.top) / 2 - box.top : box.height;
  });
}

export function textNodeAt(element: HTMLElement, offset: number): { node: Text; offset: number } | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let last: Text | null = null;
  while (walker.nextNode()) {
    last = walker.currentNode as Text;
    if (remaining < last.length) return { node: last, offset: remaining };
    remaining -= last.length;
  }
  return last && remaining === 0 ? { node: last, offset: last.length } : null;
}

/** First offset, within the element's own text, of a character below the given distance from its top. */
export function offsetBelow(element: HTMLElement, distance: number) {
  const text = element.textContent;
  const limit = element.getBoundingClientRect().top + distance;
  const range = measuringRange();
  const isBelow = (offset: number) => {
    // Collapsed spaces have no box, so ask the next character that does.
    for (let at = offset; at < text.length; at += 1) {
      const place = textNodeAt(element, at);
      if (!place) return true;
      range.setStart(place.node, place.offset);
      range.setEnd(place.node, place.offset + 1);
      const rects = range.getClientRects();
      const rect = rects[rects.length - 1];
      if (rect && rect.height > 0) return (rect.top + rect.bottom) / 2 > limit;
    }
    return true;
  };
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (isBelow(middle)) high = middle;
    else low = middle + 1;
  }
  while (low < text.length && /\s/.test(text.charAt(low))) low += 1;
  return snapToGrapheme(text, low, 'back');
}
