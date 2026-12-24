import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { BookError, openBook } from './open-book';
import type { BookSource, OpenBook } from './open-book';
import { Reader } from './reader';
import { defaultSettings } from './settings';
import type { ReaderSettings } from './settings';
import './reader.css';

const samples = [
  { name: 'Sample novel', url: '/fixtures/novel.pdf' },
  { name: 'Sample two-column paper', url: '/fixtures/two-column.pdf' },
];

export default function ReaderPanel() {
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
          <input type="file" accept="application/pdf,.pdf" onChange={openFile} />
        </label>
        {samples.map((sample) => (
          <button key={sample.url} type="button" onClick={() => open(sample)}>{sample.name}</button>
        ))}
      </div>
      {selection && (
        <OpeningBook
          key={selection.version} source={selection.source} settings={settings} onSettings={setSettings}
          onCancel={() => setSelection(undefined)}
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
  const [book, setBook] = useState<OpenBook>();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState('');
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    openBook(source, signal, (done, total) => { if (!signal.aborted) setProgress({ done, total }); })
      .then((opened) => { if (!signal.aborted) setBook(opened); })
      .catch((cause: unknown) => {
        if (!signal.aborted) setError(cause instanceof BookError ? cause.message : 'The PDF could not be opened.');
      });
    return () => controller.abort();
  }, [source]);

  useEffect(() => {
    if (book) container.current?.scrollIntoView({ block: 'start' });
  }, [book]);

  if (error) return <p role="alert">{error}</p>;
  if (!book) {
    return (
      <div className="controls reflow-opening">
        <p role="status">{progress ? `Reading page ${progress.done} of ${progress.total}…` : 'Opening PDF…'}</p>
        {progress && <progress value={progress.done} max={progress.total} aria-label="Pages read" />}
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    );
  }
  return (
    <div ref={container} className="reflow-container">
      <Reader book={book} title={source.name.replace(/\.pdf$/i, '')} settings={settings} onSettings={onSettings} />
    </div>
  );
}
