import { AnnotationMode, OPS } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import { extractGraphics } from './extract-graphics.ts';
import type { GraphicRegion, NormBox, PageWarning, SourcePage, TextRun } from './model.ts';

export const maxTextRuns = 20_000;
export const maxTextUnits = 400_000;

type Box = readonly [number, number, number, number];
type FontMetrics = { ascent: number; descent: number; vertical?: boolean };
type FontTraits = { name: string | undefined; bold: boolean; italic: boolean };

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** PDF.js work cannot be interrupted, so stop waiting for it instead. */
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason as Error);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

const fontTimeout = 5_000;

/**
 * PDF.js publishes a font only after the browser has loaded it, which can be later than
 * the operators that use it. Without waiting, bold text would depend on timing.
 */
async function waitForFonts(page: PDFPageProxy, fnArray: readonly number[], argsArray: readonly unknown[]) {
  const names = new Set<string>();
  for (const [index, operation] of fnArray.entries()) {
    const args = argsArray[index];
    if (operation === OPS.setFont && Array.isArray(args) && typeof args[0] === 'string') names.add(args[0]);
  }
  const waiting = [...names].filter((name) => !page.commonObjs.has(name)).map((name) =>
    new Promise<void>((resolve) => { page.commonObjs.get(name, () => resolve(), () => resolve()); }));
  if (waiting.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(waiting),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, fontTimeout); }),
  ]);
  clearTimeout(timer);
}

function readFont(page: PDFPageProxy, id: string): FontTraits {
  const font: unknown = page.commonObjs.has(id) ? page.commonObjs.get(id) : undefined;
  if (typeof font !== 'object' || font === null) return { name: undefined, bold: false, italic: false };
  const { name, bold, black, italic } = font as Record<string, unknown>;
  const fontName = typeof name === 'string' ? name.replace(/^[A-Z]{6}\+/, '') : undefined;
  return {
    name: fontName,
    bold: bold === true || black === true || /bold|black|heavy|demi|^CMBX|^CMB\d/i.test(fontName ?? ''),
    italic: italic === true || /ital|obliq|slanted|^CMTI|^CMSL/i.test(fontName ?? ''),
  };
}

/** Splits text at spaces, keeping each trailing space with its word. */
function splitWords(text: string) {
  return text.match(/\S+\s*/g) ?? [];
}

export function looksGarbled(text: string) {
  const visible = text.replace(/\s/g, '');
  if (visible.length < 20) return /\uFFFD{3,}/.test(visible);
  const unreadable = visible.match(/[\uFFFD\p{Co}\p{Cc}]/gu)?.length ?? 0;
  if (unreadable / visible.length > 0.1) return true;
  // A missing character map usually yields shifted letters. These eight make up well over
  // half of ordinary text in English and most languages written in Latin letters.
  const letters = visible.match(/[a-z]/gi) ?? [];
  if (letters.length < 100 || letters.length < visible.length * 0.5) return false;
  const common = letters.filter((letter) => /[eaionstr]/i.test(letter)).length;
  return common / letters.length < 0.42;
}

function covered(regions: readonly GraphicRegion[], width: number, height: number) {
  return regions.reduce((total, { bbox }) => {
    const isRule = Math.min((bbox[2] - bbox[0]) * width, (bbox[3] - bbox[1]) * height) <= 4;
    return isRule ? total : total + (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
  }, 0);
}

/** Raster pages whose words are not in the text layer, including pictures below a digital heading. */
function needsOcr(runs: readonly TextRun[], graphics: readonly GraphicRegion[], width: number, height: number) {
  const characters = runs.reduce((total, run) => total + run.text.trim().length, 0);
  if (characters === 0) return covered(graphics, width, height) > 0.01;
  if (characters > 200) return false;
  const bare = graphics.filter(({ kind, bbox }) => kind === 'image' && !runs.some((run) => {
    const x = (run.bbox[0] + run.bbox[2]) / 2;
    const y = (run.bbox[1] + run.bbox[3]) / 2;
    return x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3];
  }));
  return covered(bare, width, height) > 0.1;
}

async function readRuns(page: PDFPageProxy, crop: Box, signal: AbortSignal) {
  const [cropX0, cropY0, cropX1, cropY1] = crop;
  const height = cropY1 - cropY0;
  const runs: TextRun[] = [];
  const fonts = new Map<string, FontTraits>();
  // A chunk describes only the fonts that no earlier chunk has used.
  const styles = new Map<string, FontMetrics>();
  let units = 0;
  let truncated = false;

  const reader = page.streamTextContent({ includeMarkedContent: false }).getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!truncated) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      for (const [name, style] of Object.entries(value.styles as Record<string, FontMetrics>)) styles.set(name, style);
      for (const item of value.items) {
        if (!('str' in item) || item.str === '') continue;
        const previous = runs.at(-1);
        if (item.str.trim() === '') {
          if (previous && !item.hasEOL && !previous.text.endsWith(' ')) previous.text += ' ';
          continue;
        }
        const [a, b, c, d, e, f] = item.transform as [number, number, number, number, number, number];
        const along = Math.hypot(a, b);
        const up = Math.hypot(c, d);
        if (![along, up, e, f, item.width, item.height].every(Number.isFinite) || along === 0 || up === 0) continue;

        const style = styles.get(item.fontName);
        const size = item.height || up;
        const ascent = style && style.ascent > 0 && style.ascent < 1.5 ? style.ascent : 0.8;
        const descent = style && style.descent < 0 && style.descent > -1 ? style.descent : -0.2;
        const [ux, uy] = [a / along, b / along];
        const [vx, vy] = [c / up, d / up];
        // Vertical writing advances down the page from the top centre of the first glyph.
        const vertical = style?.vertical === true;
        const boxAt = (from: number, to: number): Box => {
          const corners = vertical
            ? [[-size / 2, -from * item.height], [size / 2, -to * item.height]]
            : [[from * item.width, descent * size], [to * item.width, ascent * size]];
          const [[s0, t0], [s1, t1]] = corners as [[number, number], [number, number]];
          const xs = [s0 * ux + t0 * vx, s1 * ux + t0 * vx, s0 * ux + t1 * vx, s1 * ux + t1 * vx];
          const ys = [s0 * uy + t0 * vy, s1 * uy + t0 * vy, s0 * uy + t1 * vy, s1 * uy + t1 * vy];
          return [e + Math.min(...xs), f + Math.min(...ys), e + Math.max(...xs), f + Math.max(...ys)];
        };

        let font = fonts.get(item.fontName);
        if (!font) {
          font = readFont(page, item.fontName);
          fonts.set(item.fontName, font);
        }
        // Whole lines are ambiguous about direction once sideways or upside down.
        // Words in sequence let reconstruction recover it from geometry alone.
        const upright = !vertical && uy === 0 && ux > 0;
        const pieces = upright || vertical ? [item.str] : splitWords(item.str);
        let offset = item.str.length - item.str.trimStart().length;
        if (upright || vertical) offset = 0;
        for (const text of pieces) {
          const box = boxAt(offset / item.str.length, (offset + text.trimEnd().length) / item.str.length);
          offset += text.length;
          // Printer marks outside the crop box are not part of the visible page.
          if (box[2] <= cropX0 || box[0] >= cropX1 || box[3] <= cropY0 || box[1] >= cropY1) continue;
          if (runs.length >= maxTextRuns || units + text.length > maxTextUnits) {
            truncated = true;
            break;
          }
          units += text.length;
          runs.push({
            text,
            bbox: canonicalBox(box, crop),
            origin: 'digital',
            fontSize: size / height,
            ...(font.name === undefined ? {} : { fontName: font.name }),
            ...(font.bold ? { bold: true } : {}),
            ...(font.italic ? { italic: true } : {}),
          });
        }
        if (truncated) break;
      }
    }
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', cancel);
    if (truncated) cancel();
    reader.releaseLock();
  }
  return { runs, truncated };
}

function canonicalBox(box: Box, crop: Box): NormBox {
  const width = crop[2] - crop[0];
  const height = crop[3] - crop[1];
  return [
    clamp((box[0] - crop[0]) / width),
    clamp((crop[3] - box[3]) / height),
    clamp((box[2] - crop[0]) / width),
    clamp((crop[3] - box[1]) / height),
  ];
}

export async function extractSourcePage(page: PDFPageProxy, signal: AbortSignal): Promise<SourcePage> {
  signal.throwIfAborted();
  const view = page.view as [number, number, number, number];
  const crop: Box = [
    Math.min(view[0], view[2]), Math.min(view[1], view[3]),
    Math.max(view[0], view[2]), Math.max(view[1], view[3]),
  ];
  const width = crop[2] - crop[0];
  const height = crop[3] - crop[1];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid PDF page dimensions.');
  }
  const warnings: PageWarning[] = [];

  // Drawing first: reading the operators is what makes PDF.js publish font names.
  let graphics: GraphicRegion[] = [];
  try {
    const operators = await abortable(
      page.getOperatorList({ annotationMode: AnnotationMode.DISABLE }), signal,
    );
    await abortable(waitForFonts(page, operators.fnArray, operators.argsArray), signal);
    const found = extractGraphics(operators, crop, (box) => canonicalBox(box, crop));
    graphics = found.regions;
    if (!found.complete) warnings.push('graphics-unreadable');
  } catch {
    signal.throwIfAborted();
    warnings.push('graphics-unreadable');
  }

  let runs: TextRun[] = [];
  try {
    const text = await readRuns(page, crop, signal);
    runs = text.runs;
    if (text.truncated) warnings.push('text-truncated');
  } catch {
    signal.throwIfAborted();
    warnings.push('text-unreadable');
  }
  if (looksGarbled(runs.map((run) => run.text).join(' '))) warnings.push('possible-garbled-text');
  if (needsOcr(runs, graphics, width, height)) warnings.push('ocr-required');

  const unit = page.userUnit || 1;
  return { pageIndex: page.pageNumber - 1, width: width * unit, height: height * unit, runs, graphics, warnings };
}
