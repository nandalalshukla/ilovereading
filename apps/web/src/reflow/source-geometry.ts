import type { InlineRegion, NormBox, TextBlock } from '../document/model';

/** Page as shown: width and height in points after the page's own rotation. */
export type SourcePageSize = { width: number; height: number; rotation: number };

/** Turns a box on the unrotated page into the same box on the page as displayed. */
export function displayBox([xMin, yMin, xMax, yMax]: NormBox, rotation: number): NormBox {
  switch (((rotation % 360) + 360) % 360) {
    case 90: return [1 - yMax, xMin, 1 - yMin, xMax];
    case 180: return [1 - xMax, 1 - yMax, 1 - xMin, 1 - yMin];
    case 270: return [yMin, 1 - xMax, yMax, 1 - xMin];
    default: return [xMin, yMin, xMax, yMax];
  }
}

const lowHeight = 36;

/** Whether a picture is about as low as a line of text, such as an equation or a check box, in points. */
export function isLowPicture(box: NormBox, page: SourcePageSize | undefined) {
  if (!page) return false;
  const [, yMin, , yMax] = displayBox(box, page.rotation);
  return (yMax - yMin) * page.height <= lowHeight;
}

export type CropSize = { width: number; height: number };

const pixelsPerPoint = 1.5;
/** Side of the target that opens the original page, below a picture or beside an equation. */
export const regionActionSize = 44;

/** Fits a crop in the text column without enlarging it past a readable scale. */
export function cropSize(
  box: NormBox, page: SourcePageSize | undefined, maxWidth: number, maxHeight: number,
): CropSize {
  if (!page) return { width: maxWidth, height: Math.min(maxHeight, maxWidth * 0.6) };
  const [xMin, yMin, xMax, yMax] = displayBox(box, page.rotation);
  const width = Math.max(1, (xMax - xMin) * page.width);
  const height = Math.max(1, (yMax - yMin) * page.height);
  const scale = Math.min(pixelsPerPoint, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

/** Height in em that a picture inside a line may have. A fraction needs more than a letter, and the line limits it too. */
const inlineHeights = { mark: [0.8, 1.1], icon: [0.8, 1.3], fraction: [1.3, 3] } as const;
const maxInlineWidth = 12;

/** Height in em and the shape of a picture inside a line, in the same proportion to the text as in the source. */
export function inlineSize(
  { at, bbox, kind, pageIndex }: InlineRegion, { sources }: TextBlock, pages: ReadonlyMap<number, SourcePageSize>,
) {
  const page = pages.get(pageIndex);
  const onPage = sources.filter((span) => span.pageIndex === pageIndex);
  const line = onPage.find(({ start, end }) => start <= at && at <= end) ?? onPage[0];
  if (!page || !line) return { height: 1, ratio: 1 };
  const [left, top, right, bottom] = displayBox(bbox, page.rotation);
  const [, lineTop, , lineBottom] = displayBox(line.bbox, page.rotation);
  const ratio = ((right - left) * page.width) / ((bottom - top) * page.height);
  const natural = (bottom - top) / (lineBottom - lineTop);
  if (!(ratio > 0) || !Number.isFinite(ratio) || !Number.isFinite(natural)) return { height: 1, ratio: 1 };
  const [least, most] = inlineHeights[kind];
  return { height: Math.min(most, Math.max(least, natural), maxInlineWidth / ratio), ratio };
}
