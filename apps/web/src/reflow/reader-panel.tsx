import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { displayName } from '../file-name';
import { BookError, openBook } from './open-book';
import type { BookSource, OpenBook, OpeningProgress, PagesOnly } from './open-book';
import { Reader } from './reader';
import { defaultSettings } from './settings';
import type { ReaderSettings } from './settings';
import { SourceView } from './source-view';
import './reader.css';

const samples = [
  { name: 'Sample novel', url: '/fixtures/novel.pdf' },
  { name: 'Sample two-column paper', url: '/fixtures/two-column.pdf' },
];

function progressText({ done, total, step }: OpeningProgress) {
  // Arranging the pages into a book starts when the last one is read.
  if (done === total) return 'Arranging the text…';
  if (step === 'scan') return `Page ${done + 1} of ${total} is a scan. Reading its text…`;
  if (step === 'picture') return `Page ${done + 1} of ${total} has a picture. Looking for text in it…`;
  return `Reading page ${done + 1} of ${total}…`;
}

export default function ReaderPanel() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<{ source: BookSource; version: number }>();
  const [settings, setSettings] = useState<ReaderSettings>(() => ({
    ...defaultSettings,
    tone: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : defaultSettings.tone,
  }));

  function open(source: BookSource) {
    setSelection((previous) => ({ source, version: (previous?.version ?? 0) + 1 }));
  }

  function openFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (file) open({ name: file.name, file });
    event.currentTarget.value = '';
  }

  return (
    <section className="reflow-view" aria-labelledby="reflow-title">
      <h2 id="reflow-title">Reader</h2>
      <p>Read a PDF as a book whose text fits your screen. Files stay on this device.</p>
      <div className="controls">
        <label>
          Open a PDF
          <input ref={fileInput} type="file" accept="application/pdf,.pdf" onChange={openFile} />
        </label>
        {samples.map((sample) => (
          <button key={sample.url} type="button" onClick={() => open(sample)}>{sample.name}</button>
        ))}
      </div>
      {selection && (
        <OpeningBook
          key={selection.version} source={selection.source} settings={settings} onSettings={setSettings}
          onCancel={() => { fileInput.current?.focus(); setSelection(undefined); }}
        />
      )}
    </section>
  );
}

function OpeningBook({ source, settings, onSettings, onCancel }: {
  source: BookSource;
  settings: ReaderSettings;
  onSettings: (settings: ReaderSettings) => void;
  onCancel: () => void;
}) {
  const [book, setBook] = useState<OpenBook | PagesOnly>();
  const [progress, setProgress] = useState<OpeningProgress>();
  const [error, setError] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    openBook(source, signal, (next) => { if (!signal.aborted) setProgress(next); })
      .then((opened) => { if (!signal.aborted) setBook(opened); })
      .catch((cause: unknown) => {
        if (!signal.aborted) setError(cause instanceof BookError ? cause.message : 'The PDF could not be opened.');
      });
    return () => controller.abort();
  }, [source]);

  useEffect(() => {
    if (!book?.document || !container.current) return;
    container.current.scrollIntoView({ block: 'start' });
    // The arrow keys should turn pages at once, unless the reader has moved on to something else.
    const active = document.activeElement;
    const view = container.current.closest('.reflow-view');
    if (active && (view?.contains(active) || active.contains(container.current))) {
      container.current.querySelector<HTMLElement>('.reflow-stage')?.focus({ preventScroll: true });
    }
  }, [book]);

  // The Cancel button may have held the focus until the error replaced it.
  useEffect(() => {
    if (error && document.activeElement === document.body) alert.current?.focus();
  }, [error]);

  if (error) return <p ref={alert} role="alert" tabIndex={-1}>{error}</p>;
  if (!book) {
    return (
      <div className="controls reflow-opening">
        <p role="status">{progress ? progressText(progress) : 'Opening PDF…'}</p>
        {progress && <progress value={progress.done} max={progress.total} aria-label="Pages read" />}
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    );
  }
  if (!book.document) return <OriginalOnly pdf={book.pdf} />;
  return (
    <div ref={container} className="reflow-container">
      <Reader book={book} title={displayName(source.name.replace(/\.pdf$/i, ''))} settings={settings} onSettings={onSettings} />
    </div>
  );
}

/** The PDF opened, so its pages can be read as they are. */
function OriginalOnly({ pdf }: { pdf: PagesOnly['pdf'] }) {
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  // The Cancel button may have held the focus until this replaced it.
  useEffect(() => { if (document.activeElement === document.body) button.current?.focus(); }, []);

  return (
    <div className="reflow-pages-only">
      <p role="alert">The PDF opened, but its text could not be prepared for reading as a book. You can still read the original pages.</p>
      <button ref={button} type="button" onClick={() => setIsOpen(true)}>View original pages</button>
      {isOpen && (
        <SourceView
          pdf={pdf} initialPage={0} startsLarge={false} highlights={[]}
          onClose={() => {
            setIsOpen(false);
            // Safari does not focus a clicked button, so the dialog has nothing to give focus back to.
            window.setTimeout(() => { if (document.activeElement === document.body) button.current?.focus(); }, 0);
          }}
        />
      )}
    </div>
  );
}
