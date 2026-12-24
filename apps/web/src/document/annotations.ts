import type { PDFPageProxy } from 'pdfjs-dist';
import { abortable } from './abortable.ts';
import type { NormBox, PageEntry } from './model.ts';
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
  exportValue?: unknown;
  buttonValue?: unknown;
};

const invisibleFlags = 0x02 | 0x20; // Hidden and NoView
/** Links are drawn as part of the page, and a popup repeats the comment it belongs to. */
const silent = new Set(['Link', 'Popup']);
/** These only mark text that is on the page anyway. */
const markup = new Set(['Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Caret']);
const maxEntries = 500;

const valueText = (value: unknown) => (Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : '').trim();

function hasContent({ subtype, fieldType, fieldValue, checkBox, radioButton, hasAppearance, contentsObj }: Annotation) {
  if (subtype !== 'Widget') return hasAppearance === true || Boolean(contentsObj?.str?.trim()) || subtype !== 'Text';
  // An empty box is also an answer.
  if (checkBox || radioButton) return true;
  if (fieldType === 'Tx' || fieldType === 'Ch') {
    return valueText(fieldValue) !== '';
  }
  return hasAppearance === true;
}

function readEntry(annotation: Annotation): Omit<PageEntry, 'bbox'> {
  const { subtype, fieldValue, checkBox, radioButton, exportValue, buttonValue, contentsObj } = annotation;
  if (checkBox || radioButton) {
    const own = valueText(checkBox ? exportValue : buttonValue);
    const value = valueText(fieldValue);
    return { text: value !== '' && value !== 'Off' && (own === '' || value === own) ? '☑' : '☐', tickBox: true };
  }
  const text = subtype === 'Widget' ? valueText(fieldValue) : contentsObj?.str?.trim() ?? '';
  return text ? { text } : {};
}

/** Form entries, comments and stamps that are visible on the page. They are not part of its text. */
export async function readAnnotations(
  page: PDFPageProxy, crop: UserBox, toCanonical: (box: UserBox) => NormBox, signal: AbortSignal,
): Promise<{ visible: boolean; entries: PageEntry[] }> {
  let annotations: Annotation[];
  try {
    annotations = await abortable(page.getAnnotations({ intent: 'display' }), signal) as Annotation[];
  } catch {
    signal.throwIfAborted();
    // Unreadable annotations may hold content, so the reader should compare with the page.
    return { visible: true, entries: [] };
  }
  const shown = annotations.flatMap((annotation) => {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = annotation.rect ?? [];
    const box: UserBox = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    const onPage = Math.min(box[2], crop[2]) > Math.max(box[0], crop[0]) && Math.min(box[3], crop[3]) > Math.max(box[1], crop[1]);
    return onPage && !silent.has(annotation.subtype ?? '') && ((annotation.annotationFlags ?? 0) & invisibleFlags) === 0 &&
      hasContent(annotation) ? [{ annotation, box }] : [];
  });
  return {
    visible: shown.length > 0,
    entries: shown.filter(({ annotation }) => !markup.has(annotation.subtype ?? '')).slice(0, maxEntries)
      .map(({ annotation, box }) => ({ bbox: toCanonical(box), ...readEntry(annotation) })),
  };
}
