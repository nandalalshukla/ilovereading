import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ActionButton } from '../action-button';
import type { NormBox } from '../document/model';
import { displayBox } from './source-geometry';
import type { SourcePageSize } from './source-geometry';
import { renderCrop, sourcePageSize } from './source-render';

const wholePage: NormBox = [0, 0, 1, 1];

export type SourceHighlight = { id: string; pageIndex: number; box: NormBox };

export function SourceView({ pdf, initialPage, startsLarge, highlights, onClose }: {
  pdf: PDFDocumentProxy;
  initialPage: number;
  startsLarge: boolean;
  highlights: readonly SourceHighlight[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pageIndex, setPageIndex] = useState(initialPage);
  const [isLarge, setIsLarge] = useState(startsLarge);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // The browser would start on “Previous”, which does nothing on the first page. From here the arrow keys scroll.
    element?.querySelector<HTMLElement>('.reflow-source-scroll')?.focus();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} className="reflow-source" aria-labelledby="reflow-source-title" onClose={onClose}>
      <header className="reflow-source-bar">
        <h4 id="reflow-source-title" aria-live="polite">Original page {pageIndex + 1} of {pdf.numPages}</h4>
        <div className="reflow-buttons">
          <ActionButton disabled={pageIndex === 0} onClick={() => setPageIndex(pageIndex - 1)}>Previous</ActionButton>
          <ActionButton disabled={pageIndex >= pdf.numPages - 1} onClick={() => setPageIndex(pageIndex + 1)}>Next</ActionButton>
          <button type="button" aria-pressed={isLarge} onClick={() => setIsLarge(!isLarge)}>Enlarge</button>
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </header>
      <div className="reflow-source-scroll" tabIndex={0} role="group" aria-label="Original page">
        <SourcePageView
          key={`${pageIndex}:${isLarge}`} pdf={pdf} pageIndex={pageIndex} isLarge={isLarge}
          highlights={highlights.filter((highlight) => highlight.pageIndex === pageIndex)}
        />
      </div>
    </dialog>
  );
}

function SourcePageView({ pdf, pageIndex, isLarge, highlights }: {
  pdf: PDFDocumentProxy;
  pageIndex: number;
  isLarge: boolean;
  highlights: readonly SourceHighlight[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<SourcePageSize & { shownWidth: number }>();
  const [state, setState] = useState<'pending' | 'ready' | 'error'>('pending');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const measured = await sourcePageSize(pdf, pageIndex);
      if (signal.aborted || !canvas.current) return;
      const area = canvas.current.closest('.reflow-source-scroll');
      const room = area ? area.clientWidth - 32 : measured.width;
      const fit = Math.min(room, measured.width * 1.5);
      const shownWidth = isLarge ? Math.max(fit * 1.8, measured.width * 1.5) : fit;
      setSize({ ...measured, shownWidth });
      await renderCrop(pdf, pageIndex, wholePage, canvas.current, shownWidth, signal);
      if (!signal.aborted) setState('ready');
    })().catch(() => { if (!signal.aborted) setState('error'); });
    return () => controller.abort();
  }, [pdf, pageIndex, isLarge]);

  return (
    <>
      {state === 'pending' && <p role="status">Drawing the original page…</p>}
      {state === 'error' && <p role="alert">This page could not be drawn.</p>}
      <div className="reflow-source-page" style={{ inlineSize: size?.shownWidth }} hidden={state === 'error'}>
        <canvas ref={canvas} role="img" aria-label={`Original page ${pageIndex + 1}`} />
        {size && state === 'ready' && highlights.map(({ id, box }, index) => {
          const [xMin, yMin, xMax, yMax] = displayBox(box, size.rotation);
          return (
            <span
              key={index} className="reflow-source-highlight" data-highlight-id={id}
              style={{
                insetInlineStart: `${xMin * 100}%`,
                insetBlockStart: `${yMin * 100}%`,
                inlineSize: `${(xMax - xMin) * 100}%`,
                blockSize: `${(yMax - yMin) * 100}%`,
              }}
            />
          );
        })}
      </div>
    </>
  );
}
