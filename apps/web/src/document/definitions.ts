import { median, middleOf, overlap, unionAll, widthOf } from './geometry.ts';
import { segmentText } from './layout.ts';
import type { Segment } from './layout.ts';
import { endsSentence } from './text.ts';

type Pair = { term: Segment; meaning: Segment };
type List = { pairs: Pair[]; /** The further lines of the meanings. */ further: Segment[] };

const longestTerm = 30;
const leaders = /(?:[.·…]\s?){2,}$/;
const isBold = ({ pieces }: Segment) => pieces.every(({ run }) => run.bold === true);
const isBeside = (a: Segment, b: Segment) => Math.abs(a.box[3] - b.box[3]) < Math.min(a.size, b.size) * 0.3;
const startsAt = (x: number, { box, size }: Segment) => Math.abs(box[0] - x) < size * 0.4;

/** A term in the margin of its meaning, on the same line. */
function findPairs(segments: readonly Segment[]): Pair[] {
  const sorted = [...segments].sort((a, b) => a.box[0] - b.box[0]);
  return sorted.flatMap((term) => {
    const text = segmentText(term);
    if (text.length > longestTerm || !/\p{L}/u.test(text) || endsSentence(text.replace(leaders, ''))) return [];
    const meaning = sorted.find((other) => other.box[0] > term.box[2] && isBeside(term, other));
    return meaning && /\p{L}{2}/u.test(segmentText(meaning)) ? [{ term, meaning }] : [];
  });
}

/**
 * Whether the terms each open an entry. Short lines beside running text, such as notes in the
 * margin, titles in the next column or the cells of a table, can stand level with it as well.
 */
function readList(pairs: Pair[], segments: readonly Segment[], isCertain: boolean): List | null {
  if (pairs.length < 2) return null;
  pairs.sort((a, b) => a.term.box[1] - b.term.box[1]);
  const [{ term, meaning }] = pairs as [Pair];
  const { size } = term;
  const [left, start] = [term.box[0], meaning.box[0]];
  const right = Math.max(...pairs.map((pair) => pair.meaning.box[2]));
  if (pairs.filter((pair) => /\s\p{L}|\p{L}{8}/u.test(segmentText(pair.meaning))).length < pairs.length * 0.6) return null;
  if (Math.max(...pairs.map((pair) => widthOf(pair.term.box))) > (right - start) * 1.2) return null;
  // Other lines of the page reach over both parts. Text that keeps to the first one is a column of its own.
  const edge = Math.max(...pairs.map((pair) => pair.term.box[2]));
  if (segments.some((segment) => segment.box[2] < start && overlap(segment.box[0], segment.box[2], left, edge) > size && segmentText(segment).length > longestTerm)) return null;
  // Nothing but terms and titles stands in the margin of a list, while the lines of a column go on between them.
  const [top, bottom] = [term.box[1], pairs.at(-1)!.term.box[3]];
  const terms = new Set(pairs.map((pair) => pair.term));
  const between = segments.filter((segment) => !terms.has(segment) && startsAt(left, segment) && !segmentText(segment).endsWith(':') && segment.box[2] < start && segment.box[1] >= top && segment.box[3] <= bottom);
  if (between.length > pairs.length * (isCertain ? 0.1 : 0.5)) return null;
  // More cells beside them make it a table.
  const further = pairs.filter((pair) => segments.some(({ box }) => box[0] > pair.meaning.box[2] && Math.abs(middleOf(box) - middleOf(pair.meaning.box)) < size * 0.3));
  if (further.length >= pairs.length / 2 && median(pairs.map((pair) => segmentText(pair.meaning).length)) <= longestTerm) return null;

  const meanings = new Set(pairs.map((pair) => pair.meaning));
  const column = segments.filter((segment) => startsAt(start, segment)).sort((a, b) => a.box[3] - b.box[3]);
  const wrapped: Segment[] = [];
  let last: Segment | undefined;
  for (const segment of column) {
    if (meanings.has(segment)) last = segment;
    else if (last && segment.box[3] - last.box[3] < size * 1.6) {
      wrapped.push(segment);
      last = segment;
    } else last = undefined;
  }
  const opens = pairs.filter((pair) => {
    if (leaders.test(segmentText(pair.term))) return true;
    const above = column[column.indexOf(pair.meaning) - 1];
    if (!above || pair.meaning.box[3] - above.box[3] > size * 1.6) return true;
    const text = segmentText(pair.meaning);
    const firstWord = widthOf(pair.meaning.box) * text.split(' ', 1)[0]!.length / text.length;
    return endsSentence(segmentText(above)) || segmentText(above).endsWith(')') || above.box[2] + size * (isCertain ? 2 : 0.25) + firstWord < right;
  });
  // Without further lines, two lists to compare look the same.
  const isMarked = pairs.every((pair) => leaders.test(segmentText(pair.term)));
  if (wrapped.length === 0 && !isMarked && !pairs.every((pair) => isBold(pair.term))) return null;
  // The order that was found for the page stands, unless the list speaks clearly against it.
  if (isCertain && !isMarked && pairs.length < 3) return null;
  const needed = !isCertain ? 0.7 : pairs.length < 5 ? 1 : 0.8;
  return opens.length >= pairs.length * needed ? { pairs, further: wrapped } : null;
}

/**
 * Joins each term of the lists of definitions with the first line of its meaning, unless it is
 * already read just before it. As two columns, all the terms could be read first and the meanings
 * after them. The further lines are set below the term, so the whole list stands in the page like
 * any other text. Null when there is nothing to join.
 */
export function joinDefinitions(segments: readonly Segment[], order: readonly (readonly Segment[])[] | null): Segment[] | null {
  const flat = order?.flat() ?? [];
  const isRead = ({ pairs }: List) => pairs.every(({ term, meaning }) => flat[flat.indexOf(term) + 1] === meaning) &&
    // Wide gaps within one column would still make a picture of it.
    !order!.some((leaf) => {
      const gapped = pairs.filter(({ term, meaning }) => leaf.includes(term) && leaf.includes(meaning) && meaning.box[0] - term.box[2] >= term.size * 2.5);
      return gapped.length >= 3 && gapped.length >= (leaf.length - gapped.length) * 0.25;
    });
  const lists: Pair[][] = [];
  for (const pair of findPairs(segments)) {
    const own = lists.find(([first]) => startsAt(first!.term.box[0], pair.term) && startsAt(first!.meaning.box[0], pair.meaning));
    if (own) own.push(pair);
    else lists.push([pair]);
  }
  const changed = new Map<Segment, Segment | null>();
  for (const own of lists) {
    const list = readList(own, segments, order !== null);
    if (!list || (order && isRead(list))) continue;
    if ([...list.further, ...list.pairs.flatMap(({ term, meaning }) => [term, meaning])].some((segment) => changed.has(segment))) continue;
    const size = median(list.pairs.map(({ meaning }) => meaning.size));
    const left = Math.min(...list.pairs.map(({ term }) => term.box[0]));
    for (const { term, meaning } of list.pairs) {
      const inline = [...term.inline ?? [], ...meaning.inline ?? []];
      changed.set(term, {
        pieces: [...term.pieces, ...meaning.pieces], box: unionAll([term.box, meaning.box]), size, opensEntry: true,
        ...(inline.length > 0 ? { inline } : {}),
      });
      changed.set(meaning, null);
    }
    for (const segment of list.further) changed.set(segment, { ...segment, box: [left, segment.box[1], segment.box[2], segment.box[3]] });
  }
  return changed.size === 0 ? null : segments.flatMap((segment) => changed.get(segment) ?? (changed.has(segment) ? [] : [segment]));
}
