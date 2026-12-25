import { AnnotationMode, OPS } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import { abortable } from './abortable.ts';
import { readAnnotations } from './annotations.ts';
import { joinAccents, partUnseen } from './drawn-text.ts';
import type { DrawnRun } from './drawn-text.ts';
import { extractGraphics } from './extract-graphics.ts';
import { GlyphNames, measureInBrowser } from './glyph-names.ts';
import { LineMarks } from './line-marks.ts';
import { GlyphMatcher } from './match-glyphs.ts';
import type { Drawn } from './match-glyphs.ts';
import type { GraphicRegion, NormBox, PageWarning, SourcePage, TextRun } from './model.ts';
import { readOperators } from './read-operators.ts';
import type { Glyph, Painted, Shape } from './read-operators.ts';

export const maxTextRuns = 20_000;
export const maxTextUnits = 400_000;

type Box = readonly [number, number, number, number];
type FontMetrics = { vertical?: boolean };
type FontTraits = { name: string | undefined; bold: boolean; italic: boolean };

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * How far type reaches above and below its baseline, in units of its size. The values that fonts
 * state are often wrong, and words of one line would then seem to stand at different heights.
 */
const [ascent, descent] = [0.8, -0.2];
/** No capital is wider than this. A font of large initials states a smaller size than it draws. */
const widestCapital = 1.3;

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

const pictureTimeout = 30_000;

/** PDF.js publishes nothing for a picture that it left out or could not decode. */
async function findMissingPictures(page: PDFPageProxy, shapes: readonly Shape[]) {
  const named = shapes.filter(({ picture }) => picture !== undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), pictureTimeout); });
  const missing = new Set<Shape>();
  let complete = true;
  for (const shape of named) {
    const store = shape.picture!.startsWith('g_') ? page.commonObjs : page.objs;
    const picture = await Promise.race([late, new Promise<unknown>((resolve) => { store.get(shape.picture!, resolve, () => resolve(null)); })]);
    if (picture === 'late') {
      complete = false;
      break;
    }
    if (picture === null || picture === undefined) missing.add(shape);
  }
  clearTimeout(timer);
  return { missing, complete };
}

function readFont(page: PDFPageProxy, id: string): FontTraits {
  const font: unknown = page.commonObjs.has(id) ? page.commonObjs.get(id) : undefined;
  if (typeof font !== 'object' || font === null) return { name: undefined, bold: false, italic: false };
  const { name, bold, black, italic } = font as Record<string, unknown>;
  const fontName = typeof name === 'string' ? name.replace(/^[A-Z]{6}\+/, '') : undefined;
  return {
    name: fontName,
    bold: bold === true || black === true || /bold|black|heavy|demi|[a-z]-Medi(?:Ital)?$|^CMBX|^CMB\d|^SFBX|LibertineT[BZ]I?$|-Bd/i.test(fontName ?? ''),
    italic: italic === true || /ital|obliq|slanted|^CMTI|^CMSL/i.test(fontName ?? ''),
  };
}

/** Characters of ZapfDingbats that have a place outside the Unicode block made from that font. */
const elsewhere: Record<string, string> = { '%': '☎', '*': '☛', '+': '☞', H: '★', l: '●', n: '■', s: '▲', t: '▼', u: '◆', w: '◗' };

/** PDF.js returns the codes of ZapfDingbats, so a tick would read as a 4. */
export const nameDingbats = (text: string) => text.replace(/[!-~]/g, (code) =>
  elsewhere[code] ?? String.fromCodePoint(0x2700 + code.charCodeAt(0) - 0x20));
const isDingbats = ({ name }: FontTraits) => /^(?:ITC)?\s*Zapf\s*Dingbats/i.test(name ?? '');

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
  // half of ordinary text in English and most languages written in Latin letters. Letters
  // that stand alone, as in a chart or a word search, follow no such pattern.
  const letters = text.match(/[a-z]{2,}/gi)?.join('') ?? '';
  if (letters.length < 100 || letters.length < visible.length * 0.5) return false;
  const common = letters.match(/[eaionstr]/gi)?.length ?? 0;
  return common / letters.length < 0.42;
}

/** Coloured paper holds nothing to read. */
const isBackdrop = (kind: GraphicRegion['kind'], area: number) => kind === 'vector' && area >= 0.95;

function covered(regions: readonly GraphicRegion[], width: number, height: number) {
  return regions.reduce((total, { kind, bbox, missing }) => {
    const isRule = Math.min((bbox[2] - bbox[0]) * width, (bbox[3] - bbox[1]) * height) <= 4;
    const area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
    return missing || isRule || isBackdrop(kind, area) ? total : total + area;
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

type Part = { text: string; drawn: Drawn[] | null; isUnsure: boolean };

/** Gives characters with a wrong name their right one, and sets those apart that nothing can name. */
/** Some publishers' fonts name the bar of a root, drawn in many short pieces, after the letters "ffi". */
const rootBar = /(?:ffi|\uFB03){3,}/;

function correctNames(text: string, drawn: readonly Drawn[], names: GlyphNames): Part[] {
  const parts: (Part & { drawn: Drawn[] })[] = [];
  const found = rootBar.exec(text);
  const bars = { from: found?.index ?? 0, to: (found?.index ?? 0) + (found?.[0].length ?? 0) };
  for (const [index, letter] of Array.from({ length: text.length }, (_, unit) => text[unit]!).entries()) {
    const glyph = drawn[index];
    const name = glyph && glyph.text.length === 1 ? names.read(glyph) : undefined;
    const isUnsure = name === null || (index >= bars.from && index < bars.to);
    const own = name && name !== glyph!.text ? name : letter;
    let part = parts.at(-1);
    if (!part || (glyph && part.isUnsure !== isUnsure)) {
      part = { text: '', drawn: [], isUnsure };
      parts.push(part);
    }
    part.text += own;
    for (let unit = 0; unit < own.length; unit += 1) part.drawn.push(glyph);
  }
  return parts;
}

async function readRuns(page: PDFPageProxy, crop: Box, painted: Painted | undefined, signal: AbortSignal) {
  const [cropX0, cropY0, cropX1, cropY1] = crop;
  const height = cropY1 - cropY0;
  const runs: DrawnRun[] = [];
  const fonts = new Map<string, FontTraits>();
  const fontOf = (id: string) => {
    const known = fonts.get(id) ?? readFont(page, id);
    fonts.set(id, known);
    return known;
  };
  const glyphs = new GlyphMatcher(painted?.glyphs ?? []);
  const names = new GlyphNames((id) => fontOf(id).name, measureInBrowser());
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
        const previous = runs.at(-1)?.run;
        if (item.str.trim() === '') {
          if (previous && !item.hasEOL && !previous.text.endsWith(' ')) previous.text += ' ';
          continue;
        }
        const [a, b, c, d, e, f] = item.transform as [number, number, number, number, number, number];
        const along = Math.hypot(a, b);
        const up = Math.hypot(c, d);
        if (![along, up, e, f, item.width, item.height].every(Number.isFinite) || along === 0 || up === 0) continue;

        const style = styles.get(item.fontName);
        const stated = item.height || up;
        const size = /^\p{Lu}\s*$/u.test(item.str) && item.width > stated * widestCapital ? item.width / 0.8 : stated;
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

        const font = fontOf(item.fontName);
        const matched = glyphs.find(item.str, e, f);
        const drawn = matched?.drawn;
        const written = matched?.text ?? item.str;
        // Whole lines are ambiguous about direction once sideways or upside down.
        // Words in sequence let reconstruction recover it from geometry alone.
        const upright = !vertical && uy === 0 && ux > 0;
        // Vertical writing reads like lines that are turned to run down the page.
        const angle = vertical ? 90 : (360 - Math.round(Math.atan2(uy, ux) * 180 / Math.PI)) % 360;
        const pieces = upright || vertical ? [written] : splitWords(written);
        let offset = written.length - written.trimStart().length;
        if (upright || vertical) offset = 0;
        const parts = pieces.flatMap((text): (Part & { box: Box })[] => {
          const start = offset;
          offset += text.length;
          const own = drawn?.slice(start, offset) ?? null;
          const corrected = own ? correctNames(text, own, names) : [{ text, drawn: null, isUnsure: false }];
          if (corrected.length === 1) {
            return [{ ...corrected[0]!, box: boxAt(start / written.length, (start + text.trimEnd().length) / written.length) }];
          }
          const along = ([x, y]: Glyph['from']) => vertical ? (f - y) / item.height : ((x - e) * ux + (y - f) * uy) / item.width;
          return corrected.flatMap((part) => {
            const shown = part.drawn!.filter((glyph) => glyph !== undefined);
            return shown.length > 0 ? [{ ...part, box: boxAt(along(shown[0]!.from), along(shown.at(-1)!.to)) }] : [];
          });
        });
        for (const { text, box, drawn: own, isUnsure } of parts) {
          // Printer marks outside the crop box are not part of the visible page.
          if (box[2] <= cropX0 || box[0] >= cropX1 || box[3] <= cropY0 || box[1] >= cropY1) continue;
          if (runs.length >= maxTextRuns || units + text.length > maxTextUnits) {
            truncated = true;
            break;
          }
          units += text.length;
          runs.push({ drawn: own, run: {
            text: isDingbats(font) ? nameDingbats(text) : text,
            bbox: canonicalBox(box, crop),
            origin: 'digital',
            fontSize: size / height,
            ...(font.name === undefined ? {} : { fontName: font.name }),
            ...(font.bold ? { bold: true } : {}),
            ...(font.italic ? { italic: true } : {}),
            ...(painted?.fixedWidthFonts.has(item.fontName) ? { monospaced: true as const } : {}),
            ...(angle === 0 ? {} : { angle }),
            ...(isUnsure ? { unsure: true as const } : {}),
          } });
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
  for (const glyph of painted?.glyphs ?? []) glyph.text = names.read(glyph) ?? glyph.text;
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
  let painted: Painted | undefined;
  let isEmpty = false;
  try {
    const operators = await abortable(
      page.getOperatorList({ annotationMode: AnnotationMode.DISABLE }), signal,
    );
    await abortable(waitForFonts(page, operators.fnArray, operators.argsArray), signal);
    isEmpty = operators.fnArray.length === 0;
    painted = readOperators(operators, crop);
    const { missing, complete } = await abortable(findMissingPictures(page, painted.images), signal);
    for (const shape of missing) shape.missing = true;
    if (missing.size > 0) warnings.push('graphics-omitted');
    if (!complete) painted.complete = false;
  } catch {
    signal.throwIfAborted();
    warnings.push('graphics-unreadable');
  }

  let runs: TextRun[] = [];
  let unseen: TextRun[] = [];
  try {
    const text = await readRuns(page, crop, painted, signal);
    const parted = partUnseen(text.runs, painted?.images.map(({ box }) => box) ?? []);
    const accented = joinAccents(parted.seen, painted?.glyphs ?? []);
    if (accented.uncertain) warnings.push('meaning-marks-lost');
    runs = accented.runs.map(({ run }) => run);
    unseen = parted.unseen.map(({ run }) => run);
    if (painted && unseen.length > 0) {
      const hidden = new Set(parted.unseen.flatMap(({ drawn }) => drawn ?? []));
      painted.glyphs = painted.glyphs.filter((glyph) => !hidden.has(glyph));
    }
    if (text.truncated) warnings.push('text-truncated');
  } catch {
    signal.throwIfAborted();
    warnings.push('text-unreadable');
  }

  // After an error in a page, PDF.js can give up all of its drawing and still return its text.
  if (isEmpty && runs.length > 0) warnings.push('graphics-unreadable');
  let graphics: GraphicRegion[] = [];
  if (painted) {
    const { images, vectors, glyphs } = painted;
    const line = new LineMarks(runs, glyphs, crop);
    line.strikeThrough(vectors);
    const marks = line.findMarks(images, vectors);
    line.overline(vectors);
    runs = line.runs;
    const unused = (shapes: Painted['images']) => shapes.filter((shape) => !line.used.has(shape));
    const found = extractGraphics({ images: unused(images), vectors: unused(vectors), glyphs }, crop, (box) => canonicalBox(box, crop));
    graphics = [...found.regions, ...marks];
    if (!painted.complete || !found.complete) warnings.push('graphics-unreadable');
    if (line.uncertain && !warnings.includes('meaning-marks-lost')) warnings.push('meaning-marks-lost');
  }
  if (runs.some(({ text }) => rootBar.test(text)) || looksGarbled(runs.map((run) => run.text).join(' '))) warnings.push('possible-garbled-text');
  if (needsOcr(runs, graphics, width, height)) warnings.push('ocr-required');
  const { visible, entries } = await readAnnotations(page, crop, (box) => canonicalBox(box, crop), signal);
  if (visible) warnings.push('annotations-not-in-text');

  const unit = page.userUnit || 1;
  const rotation = ((page.rotate % 360) + 360) % 360;
  return {
    pageIndex: page.pageNumber - 1, width: width * unit, height: height * unit,
    ...(rotation === 90 || rotation === 180 || rotation === 270 ? { rotation } : {}),
    runs, ...(unseen.length > 0 ? { unseen } : {}), graphics, ...(entries.length > 0 ? { entries } : {}), warnings,
  };
}
