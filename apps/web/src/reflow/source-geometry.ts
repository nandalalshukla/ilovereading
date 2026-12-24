import type { NormBox } from '../document/model';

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

export type CropSize = { width: number; height: number };

const pixelsPerPoint = 1.5;
/** "View original page" and its spacing under a picture. */
export const regionActionHeight = 40;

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
