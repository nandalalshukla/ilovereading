export type OcrSelection = 'scanned' | 'mixed' | 'digital' | 'no-raster' | 'unknown';

export function selectOcr(
  text: { text: string; truncated: boolean } | undefined,
  hasRaster: boolean | undefined,
): OcrSelection {
  if (!text || text.truncated || hasRaster === undefined) return 'unknown';
  if (/[\p{L}\p{N}]/u.test(text.text)) return hasRaster ? 'mixed' : 'digital';
  return hasRaster ? 'scanned' : 'no-raster';
}
