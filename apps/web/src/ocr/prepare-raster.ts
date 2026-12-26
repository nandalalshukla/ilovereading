/** One 8-bit luminance value per pixel, row by row. */
export type GrayRaster = { data: Uint8Array; width: number; height: number };

export function toGray({ data, width, height }: ImageData): GrayRaster {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i += 1) {
    const at = i * 4;
    gray[i] = ((data[at] ?? 0) * 77 + (data[at + 1] ?? 0) * 150 + (data[at + 2] ?? 0) * 29) >> 8;
  }
  return { data: gray, width, height };
}

/**
 * Estimates the standard deviation of pixel noise. Most of a page is bare paper, so the
 * median difference between neighbours is near zero unless the paper itself is grainy.
 */
export function estimateNoise({ data, width, height }: GrayRaster): number {
  const counts = new Uint32Array(511);
  let total = 0;
  for (let y = 0; y < height; y += 4) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const difference = Math.abs((data[i - 1] ?? 0) - 2 * (data[i] ?? 0) + (data[i + 1] ?? 0));
      counts[difference] = (counts[difference] ?? 0) + 1;
      total += 1;
    }
  }
  let median = 0;
  for (let seen = counts[0] ?? 0; median < 510 && seen * 2 < total; seen += counts[median] ?? 0) median += 1;
  // For Gaussian noise this difference spreads √6 wider, and its median magnitude is 0.6745 σ.
  return median / (0.6745 * Math.sqrt(6));
}

const paperTiles = 8;

/**
 * Difference in grey levels between the lightest and darkest paper on the page. Each tile's
 * paper is its 90th percentile, which ink does not reach. Pictures count as dark paper.
 */
export function estimateUnevenness({ data, width, height }: GrayRaster): number {
  const levels: number[] = [];
  for (let row = 0; row < paperTiles; row += 1) {
    for (let column = 0; column < paperTiles; column += 1) {
      const counts = new Uint32Array(256);
      let total = 0;
      for (let y = Math.floor(row * height / paperTiles); y < Math.floor((row + 1) * height / paperTiles); y += 4) {
        const end = Math.floor((column + 1) * width / paperTiles);
        for (let x = Math.floor(column * width / paperTiles); x < end; x += 4) {
          const value = data[y * width + x] ?? 0;
          counts[value] = (counts[value] ?? 0) + 1;
          total += 1;
        }
      }
      let level = 255;
      for (let lighter = counts[level] ?? 0; level > 0 && lighter * 10 < total; lighter += counts[level] ?? 0) level -= 1;
      if (total > 0) levels.push(level);
    }
  }
  return levels.length > 0 ? Math.max(...levels) - Math.min(...levels) : 0;
}

/** Weighted 1-2-1 average along rows or columns. Edge pixels repeat outwards. */
function smoothAlong({ data, width, height }: GrayRaster, axis: 'x' | 'y'): GrayRaster {
  const result = new Uint8Array(data.length);
  const step = axis === 'x' ? 1 : width;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const isFirst = axis === 'x' ? x === 0 : y === 0;
      const isLast = axis === 'x' ? x === width - 1 : y === height - 1;
      const value = data[i] ?? 0;
      const before = isFirst ? value : data[i - step] ?? 0;
      const after = isLast ? value : data[i + step] ?? 0;
      result[i] = (before + 2 * value + after + 2) >> 2;
    }
  }
  return { data: result, width, height };
}

const smoothingPasses = 2;
const contrastGain = 3;

/** Averages out grain at the cost of some sharpness. */
export function smoothRaster(raster: GrayRaster): GrayRaster {
  let smooth = raster;
  for (let pass = 0; pass < smoothingPasses; pass += 1) smooth = smoothAlong(smoothAlong(smooth, 'x'), 'y');
  return smooth;
}

/**
 * Replaces each pixel with its contrast against the surrounding paper, which whitens
 * stains and shadows and darkens faded ink. `radius` is in pixels and must exceed the
 * height of a text line.
 */
export function flattenRaster({ data, width, height }: GrayRaster, radius: number): GrayRaster {
  // Summed-area table, so the cost does not depend on the radius.
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += data[y * width + x] ?? 0;
      sums[(y + 1) * stride + x + 1] = (sums[y * stride + x + 1] ?? 0) + row;
    }
  }
  const result = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const sum = (sums[bottom * stride + right] ?? 0) - (sums[top * stride + right] ?? 0)
        - (sums[bottom * stride + left] ?? 0) + (sums[top * stride + left] ?? 0);
      const paper = sum / ((bottom - top) * (right - left));
      const i = y * width + x;
      result[i] = Math.min(255, Math.max(0, 255 + ((data[i] ?? 0) - paper) * contrastGain));
    }
  }
  return { data: result, width, height };
}

export function toImageData({ data, width, height }: GrayRaster): ImageData {
  const image = new ImageData(width, height);
  for (let i = 0; i < data.length; i += 1) {
    image.data.fill(data[i] ?? 0, i * 4, i * 4 + 3);
    image.data[i * 4 + 3] = 255;
  }
  return image;
}
