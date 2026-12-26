import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AnnotationMode } from 'pdfjs-dist';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { ActionButton } from '../action-button';
import { displayName } from '../file-name';
import { previewDimensions } from '../pdf-source';
import { explain, toStorageError } from './errors';
import { formatCount } from './format';
import { getPage } from './journal';
import type { PageResult, StoredBook } from './journal';
import { openStoredPdf } from './open-stored-pdf';
import type { StoredPdf } from './open-stored-pdf';

export function StoredPdfView({ book, onClose }: { book: StoredBook; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const pageInput = useRef<HTMLInputElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    let pdf: StoredPdf | undefined;
    let closed = false;
    const close = () => {
      closed = true;
      pdf?.close();
    };
    const fail = (cause: unknown) => {
      if (closed) return;
      setError(explain(toStorageError(cause, 'unreadable-pdf').code, displayName(book.name)));
      setDocument(undefined);
      close();
    };
    openStoredPdf(book.id, { onReadError: fail }).then(async (opened) => {
      pdf = opened;
      if (closed) return close();
      const loaded = await opened.promise;
      if (!closed) setDocument(loaded);
    }).catch(fail);
    return close;
  }, [book.id, book.fileId, book.name]);

  useEffect(() => {
    if (pageInput.current) pageInput.current.value = String(page);
  }, [page]);

  const total = document?.numPages ?? 0;
  function goToPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const wanted = Number(new FormData(event.currentTarget).get('page'));
    if (Number.isInteger(wanted) && wanted >= 1 && wanted <= total) setPage(wanted);
  }

  return (
    <section className="storage-view" aria-labelledby="stored-pdf">
      <div className="storage-row">
        <h3 id="stored-pdf" ref={heading} tabIndex={-1}>{displayName(book.name)}</h3>
        <button type="button" onClick={onClose}>Close file</button>
      </div>
      {error && <p role="alert" className="storage-error">{error}</p>}
      {!error && !document && <p role="status">Opening file…</p>}
      {document && (
        <>
          <div className="controls">
            <ActionButton disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</ActionButton>
            <ActionButton disabled={page >= total} onClick={() => setPage(page + 1)}>Next page</ActionButton>
            <form className="controls" onSubmit={goToPage}>
              <label>
                Page
                <input
                  ref={pageInput} name="page" type="number" inputMode="numeric"
                  min={1} max={total} required defaultValue={1}
                />
              </label>
              <button type="submit">Go</button>
            </form>
          </div>
          <PageImage document={document} number={page} />
          <SavedText key={`${book.fileId}:${page}`} bookId={book.id} pageIndex={page - 1} />
        </>
      )}
    </section>
  );
}

function PageImage({ document, number }: { document: PDFDocumentProxy; number: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState<{ number: number; failed: boolean }>();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let render: RenderTask | undefined;
    (async () => {
      const page = await document.getPage(number);
      if (cancelled) return;
      const source = page.getViewport({ scale: 1 });
      const { scale, width, height } = previewDimensions(source.width, source.height);
      canvas.width = width;
      canvas.height = height;
      render = page.render({ canvas, viewport: page.getViewport({ scale }), annotationMode: AnnotationMode.ENABLE });
      await render.promise;
      page.cleanup();
      if (!cancelled) setShown({ number, failed: false });
    })().catch(() => {
      if (!cancelled) setShown({ number, failed: true });
    });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [document, number]);

  const current = shown?.number === number ? shown : undefined;
  const position = `Page ${formatCount(number)} of ${formatCount(document.numPages)}`;
  return (
    <div>
      <p role="status">{current ? position : `Opening page ${formatCount(number)}…`}</p>
      {current?.failed && <p role="alert" className="storage-error">This page could not be shown.</p>}
      <canvas ref={canvasRef} hidden={!current || current.failed} role="img" aria-label={position} />
    </div>
  );
}

function SavedText({ bookId, pageIndex }: { bookId: string; pageIndex: number }) {
  const [saved, setSaved] = useState<PageResult>();

  useEffect(() => {
    let active = true;
    getPage(bookId, pageIndex).then((result) => { if (active) setSaved(result); }, () => undefined);
    return () => { active = false; };
  }, [bookId, pageIndex]);

  if (saved?.status !== 'text') return null;
  return (
    <details>
      <summary>Saved text for this page</summary>
      {saved.truncated && <p>This page has more text than can be saved. The rest was left out.</p>}
      {saved.damaged && <p>This page is damaged, so text may be missing.</p>}
      {saved.text ? <pre>{saved.text}</pre> : <p>No text was found on this page.{!saved.damaged && ' It may be a scan.'}</p>}
    </details>
  );
}
