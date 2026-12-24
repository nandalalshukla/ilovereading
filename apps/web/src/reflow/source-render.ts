import { AnnotationMode } from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { NormBox } from '../document/model';
import { displayBox } from './source-geometry';
import type { SourcePageSize } from './source-geometry';

const maxCanvasSide = 2400;

function deviceScale(width: number, height: number) {
  const wanted = Math.min(2, Math.max(1, window.devicePixelRatio));
  return Math.min(wanted, maxCanvasSide / Math.max(width, height));
}

async function render(
  page: PDFPageProxy, canvas: HTMLCanvasElement, box: NormBox, cssWidth: number, signal: AbortSignal,
) {
  const natural = page.getViewport({ scale: 1 });
  const [xMin, yMin, xMax, yMax] = displayBox(box, page.rotate);
  const cropWidth = (xMax - xMin) * natural.width;
  const cropHeight = (yMax - yMin) * natural.height;
  if (!(cropWidth > 0 && cropHeight > 0)) throw new Error('Empty source region.');
  const cssHeight = cssWidth * cropHeight / cropWidth;
  const scale = (cssWidth / cropWidth) * deviceScale(cssWidth, cssHeight);
  canvas.width = Math.max(1, Math.round(cropWidth * scale));
  canvas.height = Math.max(1, Math.round(cropHeight * scale));
  const viewport = page.getViewport({
    scale,
    offsetX: -xMin * natural.width * scale,
    offsetY: -yMin * natural.height * scale,
  });
  const task: RenderTask = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await task.promise;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export async function renderCrop(
  pdf: PDFDocumentProxy, pageIndex: number, box: NormBox,
  canvas: HTMLCanvasElement, cssWidth: number, signal: AbortSignal,
) {
  const page = await pdf.getPage(pageIndex + 1);
  signal.throwIfAborted();
  await render(page, canvas, box, cssWidth, signal);
}

export async function sourcePageSize(pdf: PDFDocumentProxy, pageIndex: number): Promise<SourcePageSize> {
  const page = await pdf.getPage(pageIndex + 1);
  const { width, height } = page.getViewport({ scale: 1 });
  return { width, height, rotation: page.rotate };
}
