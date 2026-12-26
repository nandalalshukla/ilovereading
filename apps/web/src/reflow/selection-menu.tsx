import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import type { Locator, TextRange } from '../document/model';
import type { ReaderMenu } from './use-selection';

const gap = 10;
const touchHandle = 22;

export function SelectionMenu({ menu, stage, ref, onHighlight, onCopy, onRemove, rangesOf }: {
  menu: ReaderMenu;
  stage: RefObject<HTMLElement | null>;
  ref: RefObject<HTMLDivElement | null>;
  onHighlight: (locator: Locator) => void;
  onCopy: (ranges: readonly TextRange[]) => void;
  onRemove: (id: string) => void;
  rangesOf: (id: string) => readonly TextRange[];
}) {
  const { place } = menu;

  useLayoutEffect(() => {
    const area = stage.current;
    const box = ref.current;
    if (!area || !box) return;
    const { offsetWidth: width, offsetHeight: height } = box;
    const left = Math.min(Math.max(gap, place.left - width / 2), area.clientWidth - width - gap);
    const above = place.top - height - gap;
    const below = place.bottom + gap + (place.isTouch ? touchHandle : 0);
    const fitsBelow = below + height <= area.clientHeight - gap;
    // Touch browsers draw their own menu above the selection.
    const isAbove = place.isTouch ? !fitsBelow : above >= gap;
    const top = Math.min(Math.max(gap, isAbove ? above : below), area.clientHeight - height - gap);
    box.style.insetInlineStart = `${area.offsetLeft + left}px`;
    box.style.insetBlockStart = `${area.offsetTop + top}px`;
  }, [place, ref, stage]);

  return (
    <div
      ref={ref} className="reflow-menu" role="toolbar"
      aria-label={menu.kind === 'selection' ? 'Selected text' : 'Highlight'}
      // Keeps the text selected while a button is pressed.
      onMouseDown={(event) => event.preventDefault()}
    >
      {menu.kind === 'selection' ? (
        <>
          <button type="button" onClick={() => onHighlight(menu.locator)}>Highlight</button>
          <button type="button" onClick={() => onCopy(menu.locator.ranges)}>Copy</button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => onRemove(menu.id)}>Remove highlight</button>
          <button type="button" onClick={() => onCopy(rangesOf(menu.id))}>Copy</button>
        </>
      )}
    </div>
  );
}
