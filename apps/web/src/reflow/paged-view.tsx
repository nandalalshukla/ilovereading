import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, ReactNode, Ref } from 'react';
import type { BookLayout } from './layout-document';
import { dragCompletes, landedSpread, leafAt, mountedPages, requestTurn, turnDistance } from './turn';
import type { Turn } from './turn';

export type TurnHandle = {
  turn: (direction: 1 | -1) => void;
  /** Puts a turning page back. Returns false when nothing was turning. */
  cancel: () => boolean;
};

const turnTime = 420;
const dragStart = 10;

type Press = {
  id: number;
  x: number;
  y: number;
  time: number;
  hadSelection: boolean;
  direction: 1 | -1 | null;
};

const hasSelection = () => {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed;
};

export function PagedView({ layout, spread, animate, onLand, renderPage, ref }: {
  layout: BookLayout;
  spread: number;
  animate: boolean;
  onLand: (spread: number) => void;
  renderPage: (page: number) => ReactNode;
  ref: Ref<TurnHandle>;
}) {
  const { pages, geometry } = layout;
  const { pagesPerSpread, pageWidth, pageHeight, deskMargin, marginTop } = geometry;
  // Without a desk around it the book fills the stage, and only blank margin may leave the screen.
  const distance = turnDistance(pageWidth, pageHeight, deskMargin > 0 ? deskMargin - 1 : marginTop / 2);
  const spreadCount = Math.ceil(pages.length / pagesPerSpread);
  const desk = useRef<HTMLDivElement>(null);
  const book = useRef<HTMLDivElement>(null);
  const [turn, setTurn] = useState<Turn | null>(null);
  const active = useRef<Turn | null>(null);
  const progress = useRef(0);
  const dragging = useRef(false);
  const frame = useRef(0);
  const press = useRef<Press | null>(null);
  const cast = useRef<HTMLSpanElement>(null);
  /** Elements of the turn under way, looked up once so that a frame only writes styles. */
  const parts = useRef<{ page: HTMLElement; shade: HTMLElement; role: 'front' | 'back' | 'under-lower' | 'under-upper' }[]>([]);

  function collectParts({ lower }: Turn) {
    const pages = book.current?.querySelectorAll<HTMLElement>('[data-page]') ?? [];
    const front = (lower + 1) * pagesPerSpread - 1;
    parts.current = [...pages].flatMap((page) => {
      const shade = page.querySelector<HTMLElement>('.reflow-shade');
      const index = Number(page.dataset.page);
      const pageSpread = Math.floor(index / pagesPerSpread);
      if (!shade || (pageSpread !== lower && pageSpread !== lower + 1)) return [];
      const role = index === front ? 'front' as const
        : pagesPerSpread === 2 && index === front + 1 ? 'back' as const
          : pageSpread === lower ? 'under-lower' as const : 'under-upper' as const;
      return [{ page, shade, role }];
    });
  }

  // Progress 0 shows the lower spread and 1 the upper one, whichever way the reader goes.
  // Only transform and opacity change, so the browser does not lay out or paint the text again.
  function draw(value: number) {
    progress.current = value;
    const { degrees, edge, lift } = leafAt(value, pageWidth, pagesPerSpread, distance);
    for (const { page, shade, role } of parts.current) {
      if (role === 'front') page.style.transform = `rotateY(${-degrees}deg)`;
      if (role === 'back') page.style.transform = `rotateY(${180 - degrees}deg)`;
      shade.style.opacity = String(role === 'under-lower' ? value : role === 'under-upper' ? 1 - value : lift);
    }
    if (cast.current) {
      cast.current.style.transform = `translateX(${edge}px)`;
      cast.current.style.opacity = String(Math.sqrt(lift));
    }
  }

  function clear() {
    cancelAnimationFrame(frame.current);
    for (const { page, shade } of parts.current) {
      page.style.transform = '';
      shade.style.opacity = '';
    }
    parts.current = [];
    active.current = null;
    dragging.current = false;
    setTurn(null);
  }

  function land() {
    if (!active.current) return;
    const landed = landedSpread(active.current);
    clear();
    if (landed !== spread) onLand(landed);
  }

  function run() {
    cancelAnimationFrame(frame.current);
    const from = progress.current;
    const to = active.current?.target ?? 0;
    const duration = Math.max(120, turnTime * Math.abs(to - from));
    let start: number | undefined;
    const step = (now: number) => {
      start ??= now;
      const elapsed = Math.min(1, (now - start) / duration);
      const eased = elapsed < 0.5 ? 2 * elapsed * elapsed : 1 - (2 - 2 * elapsed) ** 2 / 2;
      draw(from + (to - from) * eased);
      if (elapsed < 1) frame.current = requestAnimationFrame(step);
      else land();
    };
    frame.current = requestAnimationFrame(step);
  }

  /** The page that holds the focus is about to become inert, and the arrow keys should go on working. */
  function keepFocus() {
    if (!book.current?.contains(document.activeElement)) return;
    book.current.closest<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }

  function begin(next: Turn, isDrag: boolean) {
    keepFocus();
    active.current = next;
    dragging.current = isDrag;
    progress.current = next.target === 1 ? 0 : 1;
    setTurn(next);
  }

  function request(direction: 1 | -1) {
    if (dragging.current) return;
    const result = requestTurn(spread, spreadCount, active.current, direction);
    if (result.type === 'none') return;
    if (result.type === 'reverse') {
      active.current = { lower: active.current!.lower, target: result.target };
      run();
      return;
    }
    if (!animate) {
      keepFocus();
      onLand(landedSpread(result.turn));
      return;
    }
    if (result.type === 'finish-and-start') {
      clear();
      onLand(result.landed);
    }
    begin(result.turn, false);
  }

  function cancel() {
    if (!active.current) return false;
    const origin = active.current.lower === spread ? 0 : 1;
    active.current = { ...active.current, target: origin };
    dragging.current = false;
    press.current = null;
    run();
    return true;
  }

  useImperativeHandle(ref, () => ({ turn: request, cancel }));

  // The pages of a new turn exist only after React commits them.
  useLayoutEffect(() => {
    if (!turn) return;
    collectParts(turn);
    draw(progress.current);
    if (!dragging.current) run();
  }, [turn]);

  const latestLand = useRef(onLand);
  useLayoutEffect(() => { latestLand.current = onLand; });
  // A new layout replaces this view, and a turn already under way should still count.
  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    if (active.current && !dragging.current) latestLand.current(landedSpread(active.current));
  }, []);

  // Without this Chromium treats a quick swipe as a scroll that is still moving, and ignores
  // the next tap for about a second. React attaches touch listeners that cannot do it.
  useEffect(() => {
    const element = desk.current;
    if (!element) return;
    const claimSwipe = (event: TouchEvent) => {
      const start = press.current;
      const touch = event.touches[0];
      if (!start || !touch || event.touches.length > 1 || !event.cancelable) return;
      // Dragging after a long press extends the selection, which belongs to the browser.
      if (start.hadSelection || hasSelection()) return;
      if (Math.abs(touch.clientX - start.x) > Math.abs(touch.clientY - start.y)) event.preventDefault();
    };
    element.addEventListener('touchmove', claimSwipe, { passive: false });
    return () => element.removeEventListener('touchmove', claimSwipe);
  }, []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    press.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp,
      hadSelection: hasSelection(), direction: null,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = press.current;
    if (!start || start.id !== event.pointerId || event.pointerType !== 'touch') return;
    const dx = event.clientX - start.x;
    if (start.direction === null) {
      if (!animate || active.current || start.hadSelection || hasSelection()) return;
      if (Math.abs(dx) < dragStart || Math.abs(dx) < Math.abs(event.clientY - start.y) * 1.3) return;
      const direction = dx < 0 ? 1 : -1;
      const result = requestTurn(spread, spreadCount, null, direction);
      if (result.type !== 'start') return;
      start.direction = direction;
      event.currentTarget.setPointerCapture(event.pointerId);
      begin(result.turn, true);
    }
    const travel = Math.min(1, Math.max(0, (-dx * start.direction) / (pageWidth * pagesPerSpread * 0.9)));
    if (active.current) draw(start.direction === 1 ? travel : 1 - travel);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = press.current;
    press.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const velocity = Math.abs(dx) / Math.max(1, event.timeStamp - start.time);
    if (start.direction !== null) {
      if (!active.current) return;
      const travelled = start.direction === 1 ? progress.current : 1 - progress.current;
      dragging.current = false;
      if (dragCompletes(travelled, velocity)) run();
      else cancel();
      return;
    }
    if (start.hadSelection || hasSelection()) return;
    if (event.pointerType === 'touch' && !animate && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      request(dx < 0 ? 1 : -1);
      return;
    }
    if (Math.hypot(dx, dy) > 6 || (event.target as Element).closest('button, mark, .reflow-crop, .reflow-inline')) return;
    const box = event.currentTarget.getBoundingClientRect();
    const edge = Math.max(44, geometry.marginInline + (box.width - pageWidth * pagesPerSpread) / 2);
    if (event.clientX < box.left + edge) request(-1);
    else if (event.clientX > box.right - edge) request(1);
  }

  function onPointerCancel() {
    const wasDragging = press.current?.direction != null;
    press.current = null;
    if (wasDragging) cancel();
  }

  const lower = turn?.lower;
  function placement(page: number): { side: 'left' | 'right'; isLeaf: boolean; isVisible: boolean } {
    const side = pagesPerSpread === 2 && page % 2 === 1 ? 'right' : 'left';
    const pageSpread = Math.floor(page / pagesPerSpread);
    if (lower === undefined) return { side, isLeaf: false, isVisible: pageSpread === spread };
    const isLeaf = pagesPerSpread === 1
      ? pageSpread === lower
      : page === lower * 2 + 1 || page === (lower + 1) * 2;
    return { side, isLeaf, isVisible: pageSpread === lower || pageSpread === lower + 1 };
  }

  const read = (spread + 1) / spreadCount;
  const edges = (share: number) => `${Math.round(Math.min(6, pages.length / 6) * share)}px`;
  const bookStyle = {
    inlineSize: pageWidth * pagesPerSpread,
    blockSize: pageHeight,
    perspective: distance,
    '--edges-left': edges(pagesPerSpread === 2 ? read : 0),
    '--edges-right': edges(1 - read),
  } as CSSProperties;

  return (
    <div
      ref={desk} className="reflow-desk"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
    >
      <div
        ref={book} className="reflow-book" style={bookStyle}
        data-spread={pagesPerSpread} data-turning={turn ? '' : undefined}
      >
        {mountedPages(spread, pages.length, pagesPerSpread).map((page) => {
          const { side, isLeaf, isVisible } = placement(page);
          return (
            <div
              key={page} data-page={page} data-side={side} className="reflow-page"
              data-leaf={isLeaf || undefined} inert={!isVisible || turn !== null}
              style={{
                inlineSize: pageWidth,
                visibility: isVisible ? 'visible' : 'hidden',
                paddingBlockStart: geometry.marginTop,
                paddingInline: geometry.marginInline,
              }}
            >
              <div className="reflow-page-text reflow-text">{renderPage(page)}</div>
              <span className="reflow-folio" aria-hidden="true">{page + 1}</span>
              <span className="reflow-shade" aria-hidden="true" />
            </div>
          );
        })}
        {turn && <span ref={cast} className="reflow-cast" aria-hidden="true" />}
      </div>
    </div>
  );
}
