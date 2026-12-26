import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserChecks } from './browser-checks-panel';
import { PdfInspector } from './pdf-inspector';
import { OfflineSetup } from './offline-setup';
import './style.css';

const ReaderPanel = lazy(() => import('./reflow/reader-panel'));
const StoragePanel = lazy(() => import('./storage/storage-panel'));
const DictionaryPanel = lazy(() => import('./dictionary/dictionary-panel'));

const views = [
  { id: 'inspect', label: 'Inspect', View: PdfInspector },
  { id: 'reader', label: 'Reader', View: ReaderPanel },
  { id: 'storage', label: 'Storage', View: StoragePanel },
  { id: 'dictionary', label: 'Dictionary', View: DictionaryPanel },
  { id: 'device', label: 'Device', View: BrowserChecks },
] as const;

const loading = <p role="status">Loading…</p>;

function currentView() {
  const id = window.location.hash.slice(1);
  return views.find((view) => view.id === id) ?? views[0];
}

function ReaderLab() {
  const [active, setActive] = useState(currentView);
  const [readerVisited, setReaderVisited] = useState(active.id === 'reader');
  const content = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const readerScroll = useRef(0);
  const isReader = active.id === 'reader';

  useEffect(() => {
    // The browser would restore a position measured on another view.
    window.history.scrollRestoration = 'manual';
    let shown = currentView().id;
    const onHashChange = () => {
      const next = currentView();
      if (shown === 'reader') {
        readerScroll.current = window.scrollY;
        // Everything outside an open dialog is inert, so the new view could not take the focus.
        for (const dialog of reader.current?.querySelectorAll('dialog') ?? []) dialog.close();
      }
      shown = next.id;
      setActive(next);
      if (next.id === 'reader') setReaderVisited(true);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const isFirstView = useRef(true);
  useLayoutEffect(() => {
    if (isFirstView.current) {
      isFirstView.current = false;
      return;
    }
    // An open book takes the focus itself, so that the arrow keys go on turning its pages.
    const target = active.id === 'reader' ? reader.current?.querySelector<HTMLElement>('[data-view-focus]') : null;
    (target ?? content.current)?.focus({ preventScroll: true });
    window.scrollTo(0, active.id === 'reader' ? readerScroll.current : 0);
  }, [active]);

  return (
    <>
      <header className="lab-header">
        <h1>PDF Reader Lab</h1>
        <nav aria-label="Views">
          {views.map(({ id, label }) => (
            <a key={id} href={`#${id}`} aria-current={active.id === id ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
      </header>
      <main>
        <div ref={content} tabIndex={-1} className="lab-view">
          {/* Stays mounted, so looking something up does not close the open book. */}
          {readerVisited && (
            <div ref={reader} hidden={!isReader}>
              <Suspense fallback={loading}><ReaderPanel /></Suspense>
            </div>
          )}
          {!isReader && <Suspense fallback={loading}><active.View /></Suspense>}
        </div>
        <OfflineSetup />
        {import.meta.env.PROD && (
          <p className="controls">
            <a href="/licenses/THIRD-PARTY.txt">Open-source licences</a>
            <a href="/licenses/ocr/NOTICE.txt">Text recognition licences</a>
          </p>
        )}
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<ReaderLab />);
