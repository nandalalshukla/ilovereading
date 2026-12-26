import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import type { Locator, ReflowDocument, TextRange } from '../document/model';
import { domFromRange, rangesFromDom, visibleWords, wordOnNextLine } from './dom-selection';
import { createLocator } from './locator';

/** Position is relative to the stage. Touch keeps the menu clear of the system's own handles. */
export type MenuPlace = { left: number; top: number; bottom: number; isTouch: boolean };
export type ReaderMenu =
  | { kind: 'selection'; locator: Locator; place: MenuPlace }
  | { kind: 'highlight'; id: string; place: MenuPlace };

type KeySelection = { anchor: TextRange; focus: TextRange };

function placeOf(stage: HTMLElement, rect: DOMRect, isTouch: boolean): MenuPlace {
  const box = stage.getBoundingClientRect();
  return { left: (rect.left + rect.right) / 2 - box.left, top: rect.top - box.top, bottom: rect.bottom - box.top, isTouch };
}

const indexOf = (words: readonly TextRange[], word: TextRange) => (
  words.findIndex(({ blockId, start }) => blockId === word.blockId && start === word.start)
);

export function useSelection(document: ReflowDocument, stage: RefObject<HTMLElement | null>) {
  const [menu, setMenu] = useState<ReaderMenu | null>(null);
  const [isKeyboardMode, setKeyboardMode] = useState(false);
  const menuElement = useRef<HTMLDivElement>(null);
  const keys = useRef<KeySelection | null>(null);
  const isTouch = useRef(false);
  const wantsMenuFocus = useRef(false);

  const read = useCallback(() => {
    const root = stage.current;
    const selection = window.getSelection();
    if (!root || !selection) return;
    const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const isInside = range && !range.collapsed && range.intersectsNode(root);
    const locator = isInside ? createLocator(document, rangesFromDom(root, range)) : null;
    if (!range || !locator) {
      // Some browsers clear the selection when focus moves to the menu's buttons.
      if (menuElement.current?.contains(window.document.activeElement)) return;
      setMenu((previous) => (previous?.kind === 'selection' ? null : previous));
      return;
    }
    setMenu({ kind: 'selection', locator, place: placeOf(root, range.getBoundingClientRect(), isTouch.current) });
  }, [document, stage]);

  const clear = useCallback(() => {
    keys.current = null;
    setKeyboardMode(false);
    setMenu(null);
    window.getSelection()?.removeAllRanges();
  }, []);

  useEffect(() => {
    let timer = 0;
    let isPressed = false;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!isPressed) timer = window.setTimeout(read, isTouch.current ? 250 : 60);
    };
    const onPointerDown = (event: globalThis.PointerEvent) => {
      isTouch.current = event.pointerType === 'touch';
      if (menuElement.current?.contains(event.target as Node)) return;
      // A long press selects text and may never send pointerup, so only a mouse holds the menu back.
      isPressed = event.pointerType === 'mouse';
      keys.current = null;
      setKeyboardMode(false);
      setMenu((previous) => (previous?.kind === 'highlight' ? null : previous));
    };
    const onRelease = () => {
      isPressed = false;
      schedule();
    };
    const page = window.document;
    const root = stage.current;
    page.addEventListener('selectionchange', schedule);
    page.addEventListener('pointerdown', onPointerDown, true);
    page.addEventListener('pointerup', onRelease, true);
    page.addEventListener('pointercancel', onRelease, true);
    root?.addEventListener('scroll', schedule, true);
    return () => {
      window.clearTimeout(timer);
      page.removeEventListener('selectionchange', schedule);
      page.removeEventListener('pointerdown', onPointerDown, true);
      page.removeEventListener('pointerup', onRelease, true);
      page.removeEventListener('pointercancel', onRelease, true);
      root?.removeEventListener('scroll', schedule, true);
    };
  }, [read, stage]);

  useEffect(() => {
    if (!menu || !wantsMenuFocus.current) return;
    wantsMenuFocus.current = false;
    menuElement.current?.querySelector('button')?.focus();
  }, [menu]);

  const openHighlight = useCallback((id: string, element: HTMLElement) => {
    const root = stage.current;
    if (!root) return;
    setMenu({ kind: 'highlight', id, place: placeOf(root, element.getBoundingClientRect(), isTouch.current) });
  }, [stage]);

  function select(root: HTMLElement, words: readonly TextRange[], next: KeySelection) {
    keys.current = next;
    const isForward = indexOf(words, next.anchor) <= indexOf(words, next.focus);
    const range = domFromRange(root, isForward ? next.anchor : next.focus, isForward ? next.focus : next.anchor);
    const selection = window.getSelection();
    if (!range || !selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
    const scroller = root.querySelector('.reflow-scroller');
    const focusBox = domFromRange(root, next.focus)?.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    if (scroller && focusBox && focusBox.bottom > box.bottom - 24) scroller.scrollTop += focusBox.bottom - box.bottom + 80;
    if (scroller && focusBox && focusBox.top < box.top + 8) scroller.scrollTop -= box.top - focusBox.top + 80;
  }

  /** Returns true when the key belonged to selecting text. */
  function onKey(event: KeyboardEvent): boolean {
    const root = stage.current;
    if (!root) return false;
    if (event.key === 'Enter' && (menu || keys.current)) {
      const button = menuElement.current?.querySelector('button');
      if (button) {
        button.focus();
      } else {
        wantsMenuFocus.current = true;
        read();
      }
      return true;
    }
    const words = event.key === 'Enter' || keys.current ? visibleWords(root) : [];
    if (event.key === 'Enter') {
      const box = root.getBoundingClientRect();
      const first = words.find((word) => {
        const rect = domFromRange(root, word)?.getBoundingClientRect();
        return rect && rect.top >= box.top && rect.bottom <= box.bottom;
      });
      if (!first) return false;
      setKeyboardMode(true);
      select(root, words, { anchor: first, focus: first });
      return true;
    }
    const active = keys.current;
    if (!active || !event.key.startsWith('Arrow')) return false;
    const at = indexOf(words, active.focus);
    if (at === -1) return false;
    const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const isLine = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    const next = isLine ? wordOnNextLine(root, words, at, direction) : at + direction;
    const focus = words[Math.min(words.length - 1, Math.max(0, next))]!;
    select(root, words, { anchor: event.shiftKey ? active.anchor : focus, focus });
    return true;
  }

  return { menu, menuElement, isKeyboardMode, clear, onKey, openHighlight };
}
