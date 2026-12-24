import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { layoutDocument } from './layout-document';
import type { BookLayout } from './layout-document';
import type { OpenBook } from './open-book';
import { bookGeometry } from './settings';
import type { ReaderSettings } from './settings';

const reducedMotion = '(prefers-reduced-motion: reduce)';

function subscribeToMotion(onChange: () => void) {
  const query = window.matchMedia(reducedMotion);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function usePrefersReducedMotion() {
  return useSyncExternalStore(subscribeToMotion, () => window.matchMedia(reducedMotion).matches);
}

export type StageSize = { width: number; height: number };

export function useStageSize(stage: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<StageSize | null>(null);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const read = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize((previous) => (previous?.width === width && previous.height === height ? previous : { width, height }));
    };
    read();
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 80);
    });
    observer.observe(element);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [stage]);
  return size;
}

/** Keeps the previous pages until the new ones are complete, so the book never goes blank. */
export function useBookLayout(
  book: OpenBook, host: RefObject<HTMLElement | null>, stage: StageSize | null, settings: ReaderSettings,
) {
  const [layout, setLayout] = useState<BookLayout | null>(null);
  const [state, setState] = useState<'ready' | 'slow' | 'error'>('ready');
  const { size, family, leading, layout: choice } = settings;

  useEffect(() => {
    if (!stage || !host.current || stage.width === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    const slow = window.setTimeout(() => setState('slow'), 300);
    layoutDocument({
      document: book.document,
      host: host.current,
      geometry: bookGeometry(stage.width, stage.height, settings),
      settings,
      pageSizes: book.pageSizes,
      signal,
    }).then((next) => {
      if (signal.aborted) return;
      setLayout(next);
      setState('ready');
    }).catch(() => {
      if (!signal.aborted) setState('error');
    }).finally(() => window.clearTimeout(slow));
    return () => {
      window.clearTimeout(slow);
      controller.abort();
    };
    // Paper and motion are left out because they do not move any text.
  }, [book, host, stage, size, family, leading, choice]);

  return { layout, state };
}
