import type { Bbox, Page } from 'tesseract.js';
import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url&no-inline';
import modelUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url&no-inline';
import workerUrl from 'tesseract.js/dist/worker.min.js?url&no-inline';

export type OcrWord = { text: string; confidence: number; bbox: Bbox };
export type EnglishOcrResult = { text: string; words: OcrWord[] };

const maxPixels = 4_000_000;
const ocrTimeoutMs = 60_000;

// Match the pinned Tesseract worker protocol. Owning the worker lets us stop
// initialization as well as recognition, including when no response arrives.
type WorkerReply = { jobId: string } & (
  | { status: 'progress'; data: { status: string; progress: number } }
  | { status: 'resolve'; data: unknown }
  | { status: 'reject'; data: unknown }
);
type WorkerAction = 'load' | 'loadLanguage' | 'initialize' | 'recognize';

function runWorkerJob(
  worker: Worker,
  signal: AbortSignal,
  action: WorkerAction,
  payload: Record<string, unknown>,
  transfer: Transferable[] = [],
  onProgress?: (fraction: number) => void,
): Promise<unknown> {
  signal.throwIfAborted();
  // Requests are sequential and each action occurs once per worker.
  const jobId = action;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onWorkerError);
      worker.removeEventListener('messageerror', onWorkerError);
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(signal.reason);
    };
    const onWorkerError = (event: Event) => {
      event.preventDefault();
      cleanup();
      reject(new Error('The English OCR worker stopped unexpectedly.'));
    };
    const onMessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (reply.jobId !== jobId) return;
      if (reply.status === 'progress') {
        const { status, progress } = reply.data;
        if (status === 'recognizing text' && Number.isFinite(progress)) {
          onProgress?.(Math.max(0, Math.min(1, progress)));
        }
        return;
      }
      cleanup();
      if (reply.status === 'resolve') resolve(reply.data);
      else reject(new Error('The English OCR worker could not process this page.'));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onWorkerError);
    worker.addEventListener('messageerror', onWorkerError);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      worker.postMessage({ workerId: 'english-ocr', jobId, action, payload }, transfer);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function encodePage(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      canvas.toBlob((blob) => {
        signal.removeEventListener('abort', onAbort);
        if (blob) resolve(blob);
        else reject(new Error('This page could not be prepared for OCR.'));
      }, 'image/png');
    } catch (error) {
      signal.removeEventListener('abort', onAbort);
      reject(error);
    }
  });
}

async function loadEnglishModel(signal: AbortSignal) {
  const response = await fetch(modelUrl, { signal, mode: 'same-origin', redirect: 'error' });
  if (!response.ok) throw new Error('The English OCR language file is unavailable.');
  return response.arrayBuffer();
}

export async function recognizeEnglish(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<EnglishOcrResult> {
  signal.throwIfAborted();
  const { width, height } = canvas;
  if (width === 0 || height === 0 || width * height > maxPixels) {
    throw new Error('This page exceeds the OCR lab’s raster limit.');
  }

  const jobSignal = AbortSignal.any([signal, AbortSignal.timeout(ocrTimeoutMs)]);
  const image = await (await encodePage(canvas, jobSignal)).arrayBuffer();
  const model = await loadEnglishModel(jobSignal);
  jobSignal.throwIfAborted();
  const worker = new Worker(workerUrl);
  try {
    const corePath = new URL(coreUrl, document.baseURI);
    // Tesseract treats URLs that do not end in .js as directories. A fragment
    // preserves this distinction when Vite adds a dev-server query parameter.
    if (!corePath.href.endsWith('.js')) corePath.hash = 'tesseract-core.js';
    await runWorkerJob(worker, jobSignal, 'load', {
      options: { corePath: corePath.href, lstmOnly: true, logging: false },
    });
    await runWorkerJob(worker, jobSignal, 'loadLanguage', {
      langs: [{ code: 'eng', data: new Uint8Array(model) }],
      options: { cacheMethod: 'none', lstmOnly: true },
    }, [model]);
    // 1 is Tesseract's LSTM-only engine. 3 is automatic page segmentation without OSD.
    await runWorkerJob(worker, jobSignal, 'initialize', { langs: 'eng', oem: 1 });
    const result = await runWorkerJob(worker, jobSignal, 'recognize', {
      image: new Uint8Array(image),
      options: { tessedit_pageseg_mode: '3' },
      output: { text: true, blocks: true },
    }, [image], onProgress) as Page;
    jobSignal.throwIfAborted();
    const words = (result.blocks ?? []).flatMap((block) => block.paragraphs.flatMap(
      (paragraph) => paragraph.lines.flatMap((line) => line.words.map(({ text, confidence, bbox }) => ({
        text,
        confidence,
        bbox,
      }))),
    ));
    return { text: result.text.trim(), words };
  } finally {
    worker.terminate();
  }
}
