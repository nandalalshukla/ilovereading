import { useEffect } from 'react';
import type { RefObject } from 'react';

/**
 * Moves focus to a heading when the focused control leaves the page, instead of losing it
 * to the page body. The nearest list item's heading comes first, then the container's.
 * Headings need tabIndex={-1}.
 */
export function useKeepFocus(container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    let last: { element: Element; headings: (HTMLElement | null | undefined)[] } | null = null;

    const onFocusIn = ({ target }: FocusEvent) => {
      if (!(target instanceof Element)) return;
      last = {
        element: target,
        headings: [target.closest('li')?.querySelector<HTMLElement>('h3'), root.querySelector<HTMLElement>('h2')],
      };
    };
    const onFocusOut = ({ target }: FocusEvent) => {
      // Removing an element can also report a loss of focus. Leaving the window keeps the active element.
      queueMicrotask(() => {
        if (last?.element === target && last.element.isConnected && document.activeElement !== target) last = null;
      });
    };
    const observer = new MutationObserver(() => {
      if (!last || last.element.isConnected) return;
      const { headings } = last;
      last = null;
      if (document.activeElement !== document.body) return;
      headings.find((heading) => heading?.isConnected)?.focus();
    });

    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('focusout', onFocusOut);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('focusout', onFocusOut);
      observer.disconnect();
    };
  }, [container]);
}
