import type { NormBox, SourcePage } from '../document/model';
import { countReadable, isGarbled } from './text-quality';

export type OcrPlan =
  | { recognize: true; reason: 'forced' | 'no-usable-text' | 'garbled-text' | 'unread-image'; area: NormBox }
  | { recognize: false; reason: 'digital-text' | 'nothing-to-read' };

const fullPage: NormBox = [0, 0, 1, 1];
/** Below this share of a page with digital text, an image is treated as a logo or small figure. */
const minImageArea = 0.1;
/**
 * Readable characters of digital text expected on a page-sized image that already has a
 * text layer. A prose page holds 1,000 or more. A stamped download notice stays below.
 */
const readCharactersPerPage = 400;

function imageArea([x0, y0, x1, y1]: NormBox) {
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}

/** Decides whether a page needs OCR and which part of it, from its extracted text and graphics. */
export function planOcr({ runs, graphics, warnings }: SourcePage, force = false): OcrPlan {
  if (force) return { recognize: true, reason: 'forced', area: fullPage };

  const digital = runs.filter(({ origin }) => origin === 'digital');
  const images = graphics.filter(({ kind }) => kind === 'image').map(({ bbox }) => bbox);
  if (digital.every(({ text }) => countReadable(text) === 0)) {
    // Missing evidence about the page is a reason to look at it, not to call it blank.
    const unseen = warnings.some((warning) =>
      warning === 'ocr-required' || warning === 'text-unreadable' || warning === 'graphics-unreadable');
    return images.length > 0 || unseen || digital.some(({ text }) => isGarbled(text))
      ? { recognize: true, reason: 'no-usable-text', area: fullPage }
      : { recognize: false, reason: 'nothing-to-read' };
  }
  if (warnings.includes('possible-garbled-text') || isGarbled(digital.map(({ text }) => text).join(''))) {
    return { recognize: true, reason: 'garbled-text', area: fullPage };
  }

  const unread = images.filter((image) => {
    const size = imageArea(image);
    if (size < minImageArea) return false;
    const characters = digital.reduce((sum, { text, bbox }) => {
      const x = (bbox[0] + bbox[2]) / 2;
      const y = (bbox[1] + bbox[3]) / 2;
      const inside = x >= image[0] && x <= image[2] && y >= image[1] && y <= image[3];
      return inside ? sum + countReadable(text) : sum;
    }, 0);
    return characters < readCharactersPerPage * size;
  });
  if (unread.length === 0) return { recognize: false, reason: 'digital-text' };
  return {
    recognize: true,
    reason: 'unread-image',
    area: unread.reduce(([x0, y0, x1, y1], box) => [
      Math.min(x0, box[0]), Math.min(y0, box[1]), Math.max(x1, box[2]), Math.max(y1, box[3]),
    ]),
  };
}
