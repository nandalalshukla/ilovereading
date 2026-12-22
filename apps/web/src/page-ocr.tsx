import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { recognizeEnglish } from './english-ocr';
import type { OcrSelection } from './ocr-selection';

type Result = Awaited<ReturnType<typeof recognizeEnglish>>;
type Status =
  | { kind: 'idle' }
  | { kind: 'running'; progress?: number }
  | { kind: 'complete'; result: Result }
  | { kind: 'cancelled' | 'timeout' | 'error' };

const classificationMessages: Record<OcrSelection, string> = {
  scanned: 'The text layer contains no usable text. This page has raster images.',
  mixed: 'This page has digital text and raster images. Run OCR to inspect raster text.',
  digital: 'Digital text found. Automatic OCR was skipped.',
  'no-raster': 'No raster images or usable digital text were found. Automatic OCR was skipped.',
  unknown: 'Page classification is uncertain. Run OCR to inspect the source preview.',
};

export function PageOcr({
  canvasRef,
  selection,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  selection: OcrSelection;
}) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const job = useRef<AbortController>(null);
  const start = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    setStatus({ kind: 'running' });
    const timeout = window.setTimeout(() => {
      if (job.current !== controller) return;
      job.current = null;
      controller.abort();
      setStatus({ kind: 'timeout' });
    }, 45_000);
    try {
      const { recognizeEnglish } = await import('./english-ocr');
      signal.throwIfAborted();
      const result = await recognizeEnglish(canvas, signal, (progress) => {
        if (!signal.aborted && Number.isFinite(progress)) {
          setStatus({ kind: 'running', progress: Math.max(0, Math.min(1, progress)) });
        }
      });
      if (!signal.aborted) setStatus({ kind: 'complete', result });
    } catch {
      if (!signal.aborted) setStatus({ kind: 'error' });
    } finally {
      window.clearTimeout(timeout);
      if (job.current === controller) job.current = null;
    }
  }, [canvasRef]);

  useEffect(() => {
    if (selection === 'scanned') void start();
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [selection, start]);

  function cancel() {
    job.current?.abort();
    job.current = null;
    setStatus({ kind: 'cancelled' });
  }

  return (
    <section aria-labelledby="english-ocr">
      <h3 id="english-ocr">English OCR</h3>
      <p>{classificationMessages[selection]}</p>
      {status.kind === 'running' && <p role="status">Recognizing English text…</p>}
      <div className="controls">
        <button type="button" onClick={status.kind === 'running' ? cancel : () => void start()}>
          {status.kind === 'running' ? 'Cancel OCR' : 'Run English OCR'}
        </button>
        {status.kind === 'running' && (
          <progress aria-label="OCR recognition progress" max={1} value={status.progress} />
        )}
      </div>
      {status.kind === 'error' && (
        <p role="alert">English OCR could not finish. Check that the local OCR assets are available and retry.</p>
      )}
      {status.kind === 'timeout' && (
        <p role="alert">English OCR timed out. Retry or inspect the source preview.</p>
      )}
      {status.kind === 'cancelled' && <p role="status">OCR cancelled.</p>}
      {status.kind === 'complete' && (
        <>
          <p role="status">OCR complete.</p>
          {status.result.text.trim() ? (
            <>
              <p>OCR can misread words. Compare the result with the source preview.</p>
              <pre>{status.result.text}</pre>
              <details>
                <summary>Sample OCR word positions</summary>
                <p>Pixel bounds in the source preview, measured from its top-left corner.</p>
                <ul>
                  {status.result.words.slice(0, 12).map(({ text, bbox, confidence }, index) => (
                    <li key={index}>
                      {text} ({bbox.x0}, {bbox.y0} to {bbox.x1}, {bbox.y1}), confidence {Math.round(confidence)}%
                    </li>
                  ))}
                </ul>
              </details>
            </>
          ) : <p>OCR found no English text. Check the source preview.</p>}
        </>
      )}
    </section>
  );
}
