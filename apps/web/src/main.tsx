import { lazy, Suspense, useEffect, useRef, useState } from 'react';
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

function currentView() {
  const id = window.location.hash.slice(1);
  return views.find((view) => view.id === id) ?? views[0];
}

function ReaderLab() {
  const [active, setActive] = useState(currentView);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onHashChange = () => {
      setActive(currentView());
      content.current?.focus();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return (
    <>
      <header className="lab-header">
        <h1>PDF Reader Lab</h1>
        <nav aria-label="Lab experiments">
          {views.map(({ id, label }) => (
            <a key={id} href={`#${id}`} aria-current={active.id === id ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
      </header>
      <main>
        <div ref={content} tabIndex={-1} className="lab-view">
          <Suspense fallback={<p role="status">Loading experiment…</p>}>
            <active.View />
          </Suspense>
        </div>
        <OfflineSetup />
        {import.meta.env.PROD && (
          <p><a href="/licenses/THIRD-PARTY.txt">Open-source licences</a></p>
        )}
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<ReaderLab />);
