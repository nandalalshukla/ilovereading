// Shared M1 contract between extraction, OCR, reconstruction, reflow and storage.
// Everything here is plain serializable data with no DOM or PDF.js types.

/**
 * [xMin, yMin, xMax, yMax], each 0–1, measured from the top-left corner of the
 * page's crop box BEFORE the page's /Rotate entry or any manual rotation.
 */
export type NormBox = readonly [number, number, number, number];

export type TextOrigin = 'digital' | 'ocr';

/** Mean word confidence, 0–100, below which OCR text is flagged. Evidence in ADR 0006. */
export const lowOcrConfidence = 80;

/** One positioned piece of text. Digital runs come from PDF.js, OCR runs are words. */
export type TextRun = {
  text: string;
  bbox: NormBox;
  origin: TextOrigin;
  /** Glyph height as a fraction of the page height. */
  fontSize: number;
  fontName?: string;
  bold?: boolean;
  italic?: boolean;
  /** Set in a typewriter face, where line breaks and spaces usually matter. */
  monospaced?: true;
  /** OCR only, 0–100. Heuristic, not a guarantee. */
  confidence?: number;
  /** A line is drawn through exactly this text. */
  struck?: true;
  /** Degrees that text of the file is turned clockwise on the unrotated page. Absent for upright and for recognized text. */
  angle?: number;
  /** The file gives these characters a name that their shape contradicts, so only a picture shows them right. */
  unsure?: true;
};

export type GraphicKind = 'image' | 'vector';
export type GraphicRegion = {
  kind: GraphicKind;
  bbox: NormBox;
  /** Images only. The digital text on top cannot be seen, as in a scan with a text layer. */
  hiddenText?: true;
  /** Small drawing beside a line of text. Equal numbers on one page look identical. */
  mark?: number;
  /** Images only. The file names a picture here that could not be decoded. */
  missing?: true;
  /** Vectors only. Drawings on top of the frames and tints that make up most of this one. */
  parts?: NormBox[];
};

/** A form entry or comment that a reader can see on the page. */
export type PageEntry = {
  bbox: NormBox;
  /** What was entered or written, when the file says so. A tick box has ☑ or ☐. */
  text?: string;
  tickBox?: true;
};

/** Reconstruction input for one page. */
export type SourcePage = {
  pageIndex: number;
  /** Unrotated crop box size in PDF points. */
  width: number;
  height: number;
  /** The page's /Rotate entry, clockwise. A hint for which way its text reads. */
  rotation?: 0 | 90 | 180 | 270;
  runs: TextRun[];
  /** Text of the file that the page does not show, such as what lies outside the frame of a figure. */
  unseen?: TextRun[];
  graphics: GraphicRegion[];
  /** Form entries, comments and stamps, without those that only mark text of the page. */
  entries?: PageEntry[];
  /** Ink in a scan that no recognized word explains. Absent when nobody looked at the pixels. */
  unreadInk?: NormBox[];
  warnings: PageWarning[];
};

export type PageWarning =
  | 'text-truncated'
  | 'text-unreadable'
  | 'graphics-unreadable'
  | 'low-confidence-ocr'
  | 'ocr-required'
  | 'ocr-failed'
  | 'uncertain-order'
  /** Form fields, comments or stamps are visible on the page and are not in the text. */
  | 'annotations-not-in-text'
  /** The page has content that could not be decoded, so it may look blank. */
  | 'page-damaged'
  /** Checking the page for damage took too long, so nobody knows whether it is complete. */
  | 'damage-unchecked'
  /** A strike-through, fraction or similar mark changes the meaning and is not in the text. */
  | 'meaning-marks-lost'
  /** A picture or drawing with possible meaning is not shown. */
  | 'graphics-omitted'
  /** Much running text of the page is only in a picture. */
  | 'prose-in-picture'
  | 'possible-garbled-text';

/** Maps UTF-16 offsets [start, end) of a block's text to a place on the source page. */
export type SourceSpan = { pageIndex: number; bbox: NormBox; start: number; end: number };

/** Inline styling that carries meaning, over UTF-16 offsets [start, end) of the block text. */
export type InlineStyle = { start: number; end: number; kind: 'superscript' | 'subscript' | 'strike' };

/**
 * A small picture of the source that stands between the words of a text block, drawn before
 * the UTF-16 offset `at`. Several at one offset are in reading order.
 */
export type InlineRegion = {
  at: number;
  bbox: NormBox;
  pageIndex: number;
  /** `mark` is a tick box or bullet that shows a state, `icon` a picture, `fraction` a formula in the line. */
  kind: 'mark' | 'fraction' | 'icon';
  /** Text inside the picture, such as "1/2". For search and screen readers, not part of the block's text. */
  extractedText?: string;
};

type BlockBase = {
  /** Stable within a revision and deterministic for identical input. */
  id: string;
  /** Text blocks: ordered spans covering the text. Regions: one span with start = end = 0. */
  sources: SourceSpan[];
  origin: TextOrigin | 'rendered-source';
  confidence: number | null;
};

export type TextBlock = BlockBase & { styles?: InlineStyle[]; inlineRegions?: InlineRegion[] } & (
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'listItem'; text: string }
  | { type: 'caption'; text: string }
);

/** Content kept as a picture of the source because its structure is not trusted. */
export type RegionBlock = BlockBase & {
  type: 'region';
  kind: 'figure' | 'table' | 'equation' | 'unknown' | 'page';
  /** Text extracted inside the region. For search and screen readers, never shown as prose. */
  extractedText: string;
  /**
   * Marks the place of something the text lacks. `picture`: the file holds a picture here that
   * cannot be shown, so drawing the box gives nothing. `annotation`: a form entry or comment,
   * which the picture does show. `content`: the page is damaged and may go on after this point.
   */
  loss?: 'picture' | 'annotation' | 'content';
};

export type Block = TextBlock | RegionBlock;

/** Where every run on a page went. Nothing may disappear without an entry. */
export type PageCoverage = {
  pageIndex: number;
  /** All runs of the page, seen and unseen. */
  totalRuns: number;
  inBlocks: number;
  inRegions: number;
  /** Repeated running headers, footers and page numbers, and text that the page does not show, all retained here. */
  excluded: { text: string; bbox: NormBox; reason: 'running-header' | 'running-footer' | 'page-number' | 'not-visible' }[];
  /** Drawing left out of the text. Anything that may carry meaning also sets a warning. */
  omittedGraphics?: { bbox: NormBox; reason: 'decoration' | 'bullet' | 'text-background' | 'unplaced' }[];
  warnings: PageWarning[];
};

export type ReflowDocument = {
  formatVersion: 1;
  revisionId: string;
  blocks: Block[];
  coverage: PageCoverage[];
};

/** Text position that survives typography and layout changes. Never a generated page number. */
export type TextRange = { blockId: string; start: number; end: number };

export type Locator = {
  revisionId: string;
  ranges: TextRange[];
  quote: { exact: string; prefix: string; suffix: string };
  source: { pageIndex: number; boxes: NormBox[] }[];
};

export function isTextBlock(block: Block): block is TextBlock {
  return block.type !== 'region';
}
