import { getDocument, PDFWorker } from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pdfOptions } from '../pdf-source';

type PdfSource = Omit<Parameters<typeof getDocument>[0] & object, 'worker'>;

export type OwnedPdf = {
  /** Rejects as an AbortError when the file is closed first. */
  promise: Promise<PDFDocumentProxy>;
  close: () => void;
};

/** How long PDF.js may take to clean up before its worker is stopped anyway. */
const closeGraceMs = 1000;

/**
 * Opens a PDF in a worker of its own that ends with it. PDF.js only asks its worker to stop,
 * and one that is busy searching a damaged file does not listen.
 */
export async function openOwnedPdf(source: PdfSource): Promise<OwnedPdf> {
  const worker = new PDFWorker();
  await worker.promise;
  const task = getDocument({ ...source, ...pdfOptions(), worker });
  let rejectOpening: (reason: DOMException) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => { rejectOpening = reject; });
  const promise = Promise.race([task.promise, stopped]);
  promise.catch(() => undefined);
  let isClosed = false;
  return {
    promise,
    close() {
      if (isClosed) return;
      isClosed = true;
      rejectOpening(new DOMException('The PDF was closed.', 'AbortError'));
      const stop = () => {
        globalThis.clearTimeout(timer);
        worker.destroy();
      };
      const timer = globalThis.setTimeout(stop, closeGraceMs);
      task.destroy().then(stop, stop);
    },
  };
}
