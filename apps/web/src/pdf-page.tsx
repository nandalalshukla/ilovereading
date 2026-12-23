import { useEffect, useRef, useState } from 'react';
import { AnnotationMode, OPS } from 'pdfjs-dist';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { extractText, previewDimensions } from './pdf-source';
import { PageOcr } from './page-ocr';
import { findOcrRegion } from './ocr-region';
import type { OcrRegion } from './ocr-region';
import { selectOcr } from './ocr-selection';
import type { OcrSelection } from './ocr-selection';

const rasterOperators = new Set([
  OPS.paintImageXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintInlineImageXObject,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageMaskXObject,
  OPS.paintImageMaskXObjectGroup,
  OPS.paintImageMaskXObjectRepeat,
]);

type OcrInspection = { selection: OcrSelection; region: OcrRegion | null };

export function PdfPage({
  document, number, quarterTurns,
}: {
  document: PDFDocumentProxy;
  number: number;
  quarterTurns: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [renderState, setRenderState] = useState<'pending' | 'ready' | 'error'>('pending');
  const [text, setText] = useState<Awaited<ReturnType<typeof extractText>>>();
  const [textError, setTextError] = useState(false);
  const [ocr, setOcr] = useState<OcrInspection>();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    const { signal } = controller;
    let render: RenderTask | undefined;

    async function inspectPage(canvas: HTMLCanvasElement) {
      const page = await document.getPage(number);
      if (signal.aborted) return;
      const rotation = (page.rotate - quarterTurns * 90 + 360) % 360;
      const source = page.getViewport({ scale: 1, rotation });
      const { scale, width, height } = previewDimensions(source.width, source.height);
      canvas.width = width;
      canvas.height = height;
      const viewport = page.getViewport({ scale, rotation });
      render = page.render({
        canvas,
        viewport,
        annotationMode: AnnotationMode.DISABLE,
      });
      await render.promise;
      if (signal.aborted) return;
      setRenderState('ready');
      try {
        const extracted = await extractText(page, signal).catch(() => {
          if (!signal.aborted) setTextError(true);
          return undefined;
        });
        if (signal.aborted) return;
        setText(extracted);
        const operators = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
        if (!signal.aborted) {
          const selection = selectOcr(extracted, operators.fnArray.some((op) => rasterOperators.has(op)));
          const region = selection === 'mixed'
            ? findOcrRegion(operators, viewport.transform, width, height)
            : null;
          setOcr({ selection, region });
        }
      } catch {
        if (!signal.aborted) setOcr({ selection: 'unknown', region: null });
      } finally {
        if (!signal.aborted) page.cleanup();
      }
    }

    void inspectPage(canvas).catch(() => {
      if (!signal.aborted) setRenderState('error');
    });
    return () => {
      controller.abort();
      render?.cancel();
    };
  }, [document, number, quarterTurns]);

  return (
    <div className="pdf-page">
      <div>
        <h3>Source preview</h3>
        {renderState === 'pending' && <p role="status">Rendering page…</p>}
        {renderState === 'error' && <p role="alert">This page could not be rendered.</p>}
        <canvas ref={canvasRef} hidden={renderState !== 'ready'} role="img" aria-label={`Source page ${number}`} />
      </div>
      <div>
        <h3>Extracted text</h3>
        {renderState !== 'error' && !text && !textError && <p>Reading text layer…</p>}
        {textError && <p role="alert">This page's text layer could not be read.</p>}
        {text && (
          <>
            {text.truncated && <p role="status">This page exceeded the lab's text limit. Additional text was omitted.</p>}
            {text.text ? (
              <>
                <p>Text layer order may differ from reading order. Check the source for figures, tables and equations.</p>
                <pre>{text.text}</pre>
                <details>
                  <summary>Sample text positions</summary>
                  <p>Text origins in PDF page coordinates, in PDF user units.</p>
                  <ul>
                    {text.placements.map(({ text, x, y }, index) => (
                      <li key={index}>{text} ({Math.round(x)}, {Math.round(y)})</li>
                    ))}
                  </ul>
                </details>
              </>
            ) : <p>No selectable text was found in the inspected text layer. Check the source preview.</p>}
          </>
        )}
        {ocr && <PageOcr canvasRef={canvasRef} selection={ocr.selection} region={ocr.region} />}
      </div>
    </div>
  );
}
