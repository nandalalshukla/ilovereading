import type { PDFPageProxy } from 'pdfjs-dist';
import { abortable } from './abortable.ts';
import type { UserBox } from './read-operators.ts';

/** The parts of a PDF.js annotation that show whether a reader can see something. */
type Annotation = {
  subtype?: string;
  annotationFlags?: number;
  rect?: readonly number[];
  hasAppearance?: boolean;
  contentsObj?: { str?: string };
  fieldType?: string | null;
  fieldValue?: unknown;
  checkBox?: boolean;
  radioButton?: boolean;
};

const invisibleFlags = 0x02 | 0x20; // Hidden and NoView
/** Links are drawn as part of the page, and a popup repeats the comment it belongs to. */
const silent = new Set(['Link', 'Popup']);

function hasContent({ subtype, fieldType, fieldValue, checkBox, radioButton, hasAppearance, contentsObj }: Annotation) {
  if (subtype !== 'Widget') return hasAppearance === true || Boolean(contentsObj?.str?.trim()) || subtype !== 'Text';
  // An empty box is also an answer.
  if (checkBox || radioButton) return true;
  if (fieldType === 'Tx' || fieldType === 'Ch') {
    return (Array.isArray(fieldValue) ? fieldValue.join('') : typeof fieldValue === 'string' ? fieldValue : '').trim() !== '';
  }
  return hasAppearance === true;
}

/** Whether form entries, comments or stamps are visible on the page. They are not part of its text. */
export async function hasVisibleAnnotations(page: PDFPageProxy, crop: UserBox, signal: AbortSignal) {
  let annotations: Annotation[];
  try {
    annotations = await abortable(page.getAnnotations({ intent: 'display' }), signal) as Annotation[];
  } catch {
    signal.throwIfAborted();
    // Unreadable annotations may hold content, so the reader should compare with the page.
    return true;
  }
  return annotations.some((annotation) => {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = annotation.rect ?? [];
    const onPage = Math.min(x1, crop[2]) > Math.max(x0, crop[0]) && Math.min(y1, crop[3]) > Math.max(y0, crop[1]);
    return onPage && !silent.has(annotation.subtype ?? '') && ((annotation.annotationFlags ?? 0) & invisibleFlags) === 0 &&
      hasContent(annotation);
  });
}
