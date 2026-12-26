import { describe, expect, it } from 'vitest';
import { estimateNoise, estimateUnevenness, flattenRaster, smoothRaster } from './prepare-raster';
import type { GrayRaster } from './prepare-raster';

const width = 160;
const height = 120;

function raster(paper: (x: number, y: number) => number, ink = 0): GrayRaster {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inked = y % 20 >= 8 && y % 20 < 12 && x % 6 < 2;
      data[y * width + x] = Math.min(255, Math.max(0, paper(x, y) - (inked ? ink : 0)));
    }
  }
  return { data, width, height };
}

let seed = 7;
function grain(sigma: number) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    sum += seed / 2 ** 32;
  }
  return (sum - 6) * sigma;
}

describe('raster preparation', () => {
  it('measures grain and ignores ink on clean paper', () => {
    expect(estimateNoise(raster(() => 255, 255))).toBe(0);
    const noise = estimateNoise(raster(() => 128 + grain(12), 60));
    expect(noise).toBeGreaterThan(9);
    expect(noise).toBeLessThan(16);
  });

  it('measures uneven paper and ignores ink', () => {
    expect(estimateUnevenness(raster(() => 230, 200))).toBe(0);
    expect(estimateUnevenness(raster((x) => 120 + (x * 120) / width, 60))).toBeGreaterThan(80);
  });

  it('whitens shadowed paper and keeps the ink dark', () => {
    const flat = flattenRaster(raster((x) => 100 + (x * 150) / width, 60), 20);
    const at = (x: number, y: number) => flat.data[y * width + x] ?? NaN;
    for (const x of [30, 78, 126]) {
      expect(at(x + 4, 61)).toBeGreaterThan(240);
      expect(at(x, 50)).toBeLessThan(140);
    }
  });

  it('reduces grain and keeps flat areas and edges of the image unchanged', () => {
    const noisy = raster(() => 128 + grain(12));
    expect(estimateNoise(smoothRaster(noisy))).toBeLessThan(estimateNoise(noisy) / 3);
    expect(new Set(smoothRaster(raster(() => 200)).data)).toEqual(new Set([200]));
  });
});
