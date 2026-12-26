export type Tone = 'light' | 'sepia' | 'dark';
export type LayoutChoice = 'auto' | 'one' | 'two' | 'scroll';

export type ReaderSettings = {
  /** CSS pixels, so browser zoom still applies on top. */
  size: number;
  family: 'serif' | 'sans';
  leading: number;
  tone: Tone;
  layout: LayoutChoice;
  animate: boolean;
};

export const sizes = [14, 16, 18, 20, 22, 25, 28, 32] as const;
export const leadings = [
  { value: 1.35, label: 'Tight' },
  { value: 1.55, label: 'Normal' },
  { value: 1.8, label: 'Open' },
] as const;

export const defaultSettings: ReaderSettings = {
  size: 18, family: 'serif', leading: 1.55, tone: 'light', layout: 'auto', animate: true,
};

/** Space around the book where the desk shows. A phone has none to spare. */
const wideDeskMargin = 16;

export type Geometry = {
  mode: 'paged' | 'scroll';
  pagesPerSpread: 1 | 2;
  pageWidth: number;
  pageHeight: number;
  deskMargin: number;
  marginInline: number;
  marginTop: number;
  marginBottom: number;
  contentWidth: number;
  contentHeight: number;
  /** Height of a line of body text. A whole pixel, so lines on facing pages stay level. */
  line: number;
};

const minimumColumn = 200;

export function canShowTwoPages(stageWidth: number, size: number) {
  return stageWidth / 2 - 48 >= Math.max(minimumColumn, size * 12);
}

/** Chooses page and margin sizes from the measured reading area. */
export function bookGeometry(width: number, height: number, settings: ReaderSettings): Geometry {
  const { layout, size, leading } = settings;
  const mode = layout === 'scroll' ? 'scroll' : 'paged';
  const margin = width < 640 || height < 360 || mode === 'scroll' ? 0 : wideDeskMargin;
  const stageWidth = width - margin * 2;
  const stageHeight = height - margin * 2;
  const roomForTwo = canShowTwoPages(stageWidth, size);
  const comfortableForTwo = stageWidth > stageHeight && stageWidth / 2 - 96 >= size * 19;
  const pagesPerSpread = mode === 'paged' && ((layout === 'two' && roomForTwo) || (layout === 'auto' && comfortableForTwo)) ? 2 : 1;

  const widest = size * 36 + 128;
  const pageWidth = Math.floor(Math.min(stageWidth / pagesPerSpread, widest));
  const marginInline = Math.round(Math.min(64, Math.max(20, pageWidth * 0.1)));
  const marginTop = Math.round(Math.min(56, Math.max(24, stageHeight * 0.06)));
  const marginBottom = Math.round(Math.min(60, Math.max(36, stageHeight * 0.07)));
  const line = Math.round(size * leading);
  // Whole lines keep the bottom margin even on facing pages.
  const contentHeight = Math.max(line, Math.floor((stageHeight - marginTop - marginBottom) / line) * line);
  return {
    mode,
    pagesPerSpread,
    pageWidth,
    pageHeight: stageHeight,
    deskMargin: margin,
    marginInline,
    marginTop,
    marginBottom,
    contentWidth: Math.max(1, pageWidth - marginInline * 2),
    contentHeight,
    line,
  };
}

const families = {
  serif: '"Iowan Old Style", Charter, "Palatino Linotype", Palatino, Georgia, serif',
  sans: 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
};

/** CSS variables that decide where lines break. Measuring and showing must use the same ones. */
export function typography({ size, family }: ReaderSettings, { line, contentWidth }: Geometry): Record<`--${string}`, string> {
  return {
    '--reflow-size': `${size}px`,
    '--reflow-line': `${line}px`,
    '--reflow-width': `${contentWidth}px`,
    '--reflow-family': families[family],
  };
}
