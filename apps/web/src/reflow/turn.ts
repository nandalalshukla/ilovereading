/** Which spreads are on screen, and what a request to turn should do about it. */
export type Turn = {
  /** The turning leaf lies between these neighbouring spreads. */
  lower: number;
  /** Where the reader lands if nothing changes: 0 for `lower`, 1 for `lower + 1`. */
  target: 0 | 1;
};

export type TurnRequest =
  | { type: 'none' }
  | { type: 'start'; turn: Turn }
  /** The same leaf goes back, which is how a turn is cancelled. */
  | { type: 'reverse'; target: 0 | 1 }
  /** Asked again before landing: land now, then start the next leaf. */
  | { type: 'finish-and-start'; landed: number; turn: Turn };

export const landedSpread = ({ lower, target }: Turn) => lower + target;

export function requestTurn(current: number, spreadCount: number, active: Turn | null, direction: 1 | -1): TurnRequest {
  const from = active ? landedSpread(active) : current;
  if (active && (active.target === 1 ? direction === -1 : direction === 1)) {
    return { type: 'reverse', target: active.target === 1 ? 0 : 1 };
  }
  const to = from + direction;
  if (to < 0 || to >= spreadCount) return { type: 'none' };
  const turn: Turn = direction === 1 ? { lower: from, target: 1 } : { lower: to, target: 0 };
  return active ? { type: 'finish-and-start', landed: from, turn } : { type: 'start', turn };
}

/** Release past a quarter of the way, or a flick, completes a dragged turn. */
export function dragCompletes(progress: number, velocity: number) {
  return progress > 0.25 || (progress > 0.04 && velocity > 0.4);
}

/** Pages mounted around the current spread, each with a stable key and side. */
export function mountedPages(spread: number, pageCount: number, pagesPerSpread: 1 | 2) {
  const first = Math.max(0, (spread - 1) * pagesPerSpread);
  const last = Math.min(pageCount, (spread + 2) * pagesPerSpread);
  return Array.from({ length: Math.max(0, last - first) }, (_, index) => first + index);
}
