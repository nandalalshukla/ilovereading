import { lazy, Suspense, useState } from 'react';
import type { ChangeEvent } from 'react';
const OpenedPdf = lazy(() => import('./opened-pdf'));

export type Source = { name: string; file: File } | { name: string; url: string };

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
        <button type="button" onClick={() => select({ name: 'Single-column sample', url: '/fixtures/single-column.pdf' })}>
          Single-column sample
        </button>
        <button type="button" onClick={() => select({ name: 'Academic sample', url: '/fixtures/academic.pdf' })}>
          Academic sample
        </button>
      </div>
      {selection && (
        <Suspense fallback={<p role="status">Loading PDF engine…</p>}>
          <OpenedPdf key={selection.version} source={selection.source} />
        </Suspense>
      )}
    </section>
  );
}
