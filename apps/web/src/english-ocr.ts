import type { Bbox, Page } from 'tesseract.js';
import scalarCoreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url&no-inline';
import simdCoreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url&no-inline';
import modelUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url&no-inline';
import workerUrl from 'tesseract.js/dist/worker.min.js?url&no-inline';

export type OcrWord = {
  text: string;
  confidence: number;
  bbox: Bbox;
  /** Ascender-to-descender height of the line in pixels, close to the type size. */
  lineHeight: number;
};
export type EnglishOcrResult = { text: string; words: OcrWord[] };

const maxOcrPixels = 9_000_000;
const ocrTimeoutMs = 120_000;
const idleWorkerMs = 20_000;

// Match the pinned Tesseract worker protocol. Owning the worker lets us stop
// initialization as well as recognition, including when no response arrives.
type WorkerReply = { jobId: string } & (
  | { status: 'progress'; data: { status: string; progress: number } }
  | { status: 'resolve'; data: unknown }
  | { status: 'reject'; data: unknown }
);
type WorkerAction = 'load' | 'loadLanguage' | 'initialize' | 'recognize';

let nextJob = 0;

function runWorkerJob(
  worker: Worker,
  signal: AbortSignal,
  action: WorkerAction,
  payload: Record<string, unknown>,
  transfer: Transferable[] = [],
  onProgress?: (fraction: number) => void,
): Promise<unknown> {
  signal.throwIfAborted();
  const jobId = `${action}-${nextJob++}`;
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

// A module with one 128-bit instruction. Engines without SIMD reject it.
const simdProbe = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

async function startWorker(signal: AbortSignal): Promise<Worker> {
  const model = await loadEnglishModel(signal);
  signal.throwIfAborted();
  const worker = new Worker(workerUrl);
  try {
    const corePath = new URL(WebAssembly.validate(simdProbe) ? simdCoreUrl : scalarCoreUrl, document.baseURI);
    // Tesseract treats URLs that do not end in .js as directories. A fragment
    // preserves this distinction when Vite adds a dev-server query parameter.
    if (!corePath.href.endsWith('.js')) corePath.hash = 'tesseract-core.js';
    await runWorkerJob(worker, signal, 'load', {
      options: { corePath: corePath.href, lstmOnly: true, logging: false },
    });
    await runWorkerJob(worker, signal, 'loadLanguage', {
      langs: [{ code: 'eng', data: new Uint8Array(model) }],
      options: { cacheMethod: 'none', lstmOnly: true },
    }, [model]);
    // 1 is Tesseract's LSTM-only engine.
    await runWorkerJob(worker, signal, 'initialize', { langs: 'eng', oem: 1 });
    return worker;
  } catch (error) {
    worker.terminate();
    throw error;
  }
}

// One warm worker serves consecutive pages, because loading the core and model
// costs more than reading a short page. It is released when no page follows.
let warmWorker: Worker | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();

function stopWorker() {
  warmWorker?.terminate();
  warmWorker = undefined;
}

async function recognizeNext(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<EnglishOcrResult> {
  clearTimeout(idleTimer);
  const jobSignal = AbortSignal.any([signal, AbortSignal.timeout(ocrTimeoutMs)]);
  try {
    const image = await (await encodePage(canvas, jobSignal)).arrayBuffer();
    warmWorker ??= await startWorker(jobSignal);
    // 3 is automatic page segmentation without orientation detection.
    const result = await runWorkerJob(warmWorker, jobSignal, 'recognize', {
      image: new Uint8Array(image),
      options: { tessedit_pageseg_mode: '3' },
      output: { text: true, blocks: true },
    }, [image], onProgress) as Page;
    const words = (result.blocks ?? []).flatMap((block) => block.paragraphs.flatMap(
      (paragraph) => paragraph.lines.flatMap((line) => line.words.map(({ text, confidence, bbox }) => ({
        text,
        confidence,
        bbox,
        lineHeight: line.rowAttributes.rowHeight,
      }))),
    ));
    return { text: result.text.trim(), words };
  } catch (error) {
    // Recognition blocks the worker thread, so termination is the only prompt stop.
    stopWorker();
    throw error;
  } finally {
    idleTimer = setTimeout(stopWorker, idleWorkerMs);
  }
}

/** Reads one raster. Calls run one at a time on a shared worker, in call order. */
export function recognizeEnglish(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<EnglishOcrResult> {
  const { width, height } = canvas;
  if (width === 0 || height === 0 || width * height > maxOcrPixels) {
    return Promise.reject(new Error('This page exceeds the OCR raster limit.'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) return onAbort();
    // A page cancelled while it waits must not disturb the page being read.
    signal.addEventListener('abort', onAbort, { once: true });
    queue = queue.then(async () => {
      if (signal.aborted) return;
      await recognizeNext(canvas, signal, onProgress).then(resolve, reject);
      signal.removeEventListener('abort', onAbort);
    });
  });
}
