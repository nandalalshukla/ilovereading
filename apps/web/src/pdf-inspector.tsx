import { lazy, Suspense, useState } from 'react';
import type { ChangeEvent } from 'react';

const OpenedPdf = lazy(() => import('./opened-pdf'));

export type Source = { name: string; file: File } | { name: string; url: string };

const samples = [
  { name: 'Single-column sample', url: '/fixtures/single-column.pdf' },
  { name: 'Academic sample', url: '/fixtures/academic.pdf' },
  { name: 'Clean scan sample', url: '/fixtures/clean-scan.pdf' },
  { name: 'Mixed scan sample', url: '/fixtures/mixed-scan.pdf' },
  { name: 'Noisy scan sample', url: '/fixtures/noisy-scan.pdf' },
  { name: 'Rotated scan sample', url: '/fixtures/rotated-scan.pdf' },
];

export function PdfInspector() {
  const [selection, setSelection] = useState<{ source: Source; version: number }>();
  function select(source: Source) {
    setSelection((previous) => ({ source, version: (previous?.version ?? 0) + 1 }));
  }

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (file) select({ name: file.name, file });
    event.currentTarget.value = '';
  }

  return (
    <section aria-labelledby="inspect-pdf">
      <h2 id="inspect-pdf">Inspect a PDF</h2>
      <p>Open a PDF from this device or try a synthetic sample. The lab processes selected files in your browser.</p>
      <div className="controls">
        <label>
          Local PDF
          <input type="file" accept="application/pdf,.pdf" onChange={selectFile} />
        </label>
        {samples.map((sample) => (
          <button key={sample.url} type="button" onClick={() => select(sample)}>{sample.name}</button>
        ))}
      </div>
      {selection && (
        <Suspense fallback={<p role="status">Loading PDF engine…</p>}>
          <OpenedPdf key={selection.version} source={selection.source} />
        </Suspense>
      )}
    </section>
  );
}
