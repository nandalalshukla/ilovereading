import { useEffect, useState } from 'react';
import type { PDFDocumentProxy, PDFDocumentLoadingTask } from 'pdfjs-dist';
import type { Source } from './pdf-inspector';
import { ActionButton } from './action-button';
import { displayName } from './file-name';
import { PdfPage } from './pdf-page';
import { openPdf, readPdf } from './pdf-source';

export default function OpenedPdf({ source }: { source: Source }) {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [quarterTurns, setQuarterTurns] = useState(0);

  function navigate(offset: number) {
    setPage((current) => current + offset);
    setQuarterTurns(0);
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let task: PDFDocumentLoadingTask | undefined;
    void (async () => {
      let blob: Blob;
      if ('file' in source) {
        blob = source.file;
      } else {
        const response = await fetch(source.url, { signal });
        if (!response.ok) throw new Error('Sample download failed');
        blob = await response.blob();
      }
      const data = await readPdf(blob).catch((error: unknown) => {
        if (!signal.aborted && error instanceof Error) setError(error.message);
        throw error;
      });
      if (signal.aborted) return;
      task = openPdf(data);
      const loaded = await task.promise;
      if (!signal.aborted) setDocument(loaded);
    })().catch((cause: unknown) => {
      if (signal.aborted) return;
      const message = cause instanceof Error && cause.name === 'PasswordException'
        ? 'This PDF needs a password. This app cannot open it yet.'
        : 'The PDF could not be opened. Try a different file.';
      setError((previous) => previous || message);
      void task?.destroy().catch(() => undefined);
      task = undefined;
    });
    return () => {
      controller.abort();
      void task?.destroy().catch(() => undefined);
    };
  }, [source]);

  if (error) return <p role="alert">{error}</p>;
  if (!document) return <p role="status">Opening PDF…</p>;

  return (
    <div className="inspection">
      <h3>{displayName(source.name)}</h3>
      <div className="controls" aria-label="Page navigation">
        <ActionButton disabled={page <= 1} onClick={() => navigate(-1)}>Previous page</ActionButton>
        <span role="status">Page {page} of {document.numPages}</span>
        <ActionButton disabled={page >= document.numPages} onClick={() => navigate(1)}>Next page</ActionButton>
      </div>
      <div className="controls">
        <button type="button" onClick={() => setQuarterTurns((current) => (current + 1) % 4)}>
          Rotate source left
        </button>
        {quarterTurns > 0 && <span>Preview rotated {quarterTurns * 90}° left</span>}
      </div>
      <PdfPage key={`${page}:${quarterTurns}`} document={document} number={page} quarterTurns={quarterTurns} />
    </div>
  );
}
