import type { TextRun } from '../document/model';
import type { GrayRaster } from './prepare-raster';

/** Pixels: [left, top, right, bottom]. */
export type PixelBox = { x0: number; y0: number; x1: number; y1: number };

const cellsPerInch = 25;
/** Grey levels between neighbouring cells. A hairline differs by 25, stains and shadows change slowly. */
const minContrast = 12;
/** Cells between parts of one drawing. */
const reach = 3;
/** Fewer touching cells are a speck of dust, or a dot or dash that belongs to text. */
const minStroke = 4;
/** Inches. Smaller drawings are hardly visible. */
const minSide = 0.14;
/** Many more pieces than a page has drawings mean that the paper itself was measured. */
const maxDrawings = 30;

/** Words read from handwriting, signatures and ticked boxes score below this. Measured in docs/agents/ocr-quality.md. */
const surelyRead = 75;

/** Recognized words that stand in one line, without a gap as wide as between columns. */
function toLines(words: readonly TextRun[], pageShape: number): TextRun[][] {
  const lines: TextRun[][] = [];
  for (const word of [...words].sort((a, b) => a.bbox[0] - b.bbox[0])) {
    const height = word.bbox[3] - word.bbox[1];
    const line = lines.find((own) => {
      const { bbox } = own.at(-1)!;
      const shared = Math.min(bbox[3], word.bbox[3]) - Math.max(bbox[1], word.bbox[1]);
      return shared > Math.min(height, bbox[3] - bbox[1]) * 0.4 && (word.bbox[0] - bbox[2]) * pageShape < Math.max(height, bbox[3] - bbox[1]) * 2.5;
    });
    if (line) line.push(word);
    else lines.push([word]);
  }
  return lines;
}

/**
 * The words that are certain enough to say what the ink below them is. A doubtful word inside a
 * line that was read well is still a word. Otherwise its ink stays visible as a picture.
 * `pageShape` is the page's width divided by its height.
 */
export function wordsThatExplainInk(runs: readonly TextRun[], pageShape: number): TextRun[] {
  const isSure = ({ origin, confidence = 0 }: TextRun) => origin === 'digital' || confidence >= surelyRead;
  return toLines(runs, pageShape).flatMap((line) => {
    const sure = line.filter(isSure);
    if (sure.length >= 4 && sure.length >= line.length * 0.7) return line;
    return sure.length >= line.length * 0.6 ? sure : line.filter(({ origin }) => origin === 'digital');
  });
}

type Cells = { marked: Uint8Array; columns: number; rows: number };

/** Average grey per cell, which levels out grain and dust. */
function averageCells({ data, width, height }: GrayRaster, cell: number, columns: number, rows: number) {
  const averages = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      let sum = 0;
      const [right, bottom] = [Math.min(width, (column + 1) * cell), Math.min(height, (row + 1) * cell)];
      for (let y = row * cell; y < bottom; y += 1) for (let x = column * cell; x < right; x += 1) sum += data[y * width + x]!;
      averages[row * columns + column] = sum / ((right - column * cell) * (bottom - row * cell));
    }
  }
  return averages;
}

/** Cells that differ from one beside or below them: outlines, strokes and textures. */
function findEdges(averages: Float32Array, columns: number, rows: number, contrast: number): Cells {
  const marked = new Uint8Array(averages.length);
  for (let at = 0; at < averages.length; at += 1) {
    for (const [next, exists] of [[at + 1, (at + 1) % columns !== 0], [at + columns, at + columns < averages.length]] as const) {
      const difference = exists ? averages[at]! - averages[next]! : 0;
      if (Math.abs(difference) < contrast) continue;
      // The darker one is the ink.
      marked[difference < 0 ? at : next] = 1;
    }
  }
  return { marked, columns, rows };
}

/** Removes one group of marked cells, no further than `distance` apart, and returns it. */
function takeGroup({ marked, columns, rows }: Cells, start: number, distance: number) {
  marked[start] = 0;
  const group = [start];
  for (const at of group) {
    const [column, row] = [at % columns, Math.floor(at / columns)];
    for (let y = Math.max(0, row - distance); y <= Math.min(rows - 1, row + distance); y += 1) {
      for (let x = Math.max(0, column - distance); x <= Math.min(columns - 1, column + distance); x += 1) {
        const next = y * columns + x;
        if (!marked[next]) continue;
        marked[next] = 0;
        group.push(next);
      }
    }
  }
  return group;
}

/**
 * Finds what a scan shows beside its recognized words, such as drawings and signatures.
 * Blank margins, page edges, the borders of the scans themselves and plain rules are not
 * reported. Null when there are too many pieces to tell drawings from bad paper.
 */
export function findUnreadInk(
  raster: GrayRaster,
  { words, scans, dpi, noise }: { words: readonly PixelBox[]; scans: readonly PixelBox[]; dpi: number; noise: number },
): PixelBox[] | null {
  const { width, height } = raster;
  const cell = Math.max(2, Math.round(dpi / cellsPerInch));
  const [columns, rows] = [Math.ceil(width / cell), Math.ceil(height / cell)];
  const averages = averageCells(raster, cell, columns, rows);
  const edges = findEdges(averages, columns, rows, Math.max(minContrast, noise * 6 / cell));
  const erase = ({ x0, y0, x1, y1 }: PixelBox) => {
    for (let row = Math.max(0, Math.floor(y0 / cell)); row < Math.min(rows, y1 / cell); row += 1) {
      for (let column = Math.max(0, Math.floor(x0 / cell)); column < Math.min(columns, x1 / cell); column += 1) {
        edges.marked[row * columns + column] = 0;
      }
    }
  };
  for (const { x0, y0, x1, y1 } of words) {
    // Recognized boxes can miss a descender, an accent or a trailing comma.
    const margin = cell + (y1 - y0) * 0.3;
    erase({ x0: x0 - margin, y0: y0 - margin, x1: x1 + margin, y1: y1 + margin });
  }
  for (const { x0, y0, x1, y1 } of scans) {
    const margin = cell * 1.5;
    for (const x of [x0, x1]) erase({ x0: x - margin, y0: y0 - margin, x1: x + margin, y1: y1 + margin });
    for (const y of [y0, y1]) erase({ x0: x0 - margin, y0: y - margin, x1: x1 + margin, y1: y + margin });
  }

  const strokes = { ...edges, marked: new Uint8Array(edges.marked.length) };
  for (let start = 0; start < edges.marked.length; start += 1) {
    if (!edges.marked[start]) continue;
    const group = takeGroup(edges, start, 1);
    if (group.length >= minStroke) for (const at of group) strokes.marked[at] = 1;
  }

  const drawings: PixelBox[] = [];
  for (let start = 0; start < strokes.marked.length; start += 1) {
    if (!strokes.marked[start]) continue;
    let [left, top, right, bottom] = [columns, rows, 0, 0];
    for (const at of takeGroup(strokes, start, reach)) {
      const [column, row] = [at % columns, Math.floor(at / columns)];
      left = Math.min(left, column);
      right = Math.max(right, column + 1);
      top = Math.min(top, row);
      bottom = Math.max(bottom, row + 1);
    }
    const [short, long] = [Math.min(right - left, bottom - top), Math.max(right - left, bottom - top)];
    if (long < minSide * cellsPerInch) continue;
    // Rules between columns and above footnotes hold nothing to read.
    if (short <= 2 && long >= short * 6) continue;
    const touchesEdge = left <= 1 || top <= 1 || right >= columns - 1 || bottom >= rows - 1;
    if (touchesEdge && short < cellsPerInch * 0.4) continue;
    drawings.push({ x0: left * cell, y0: top * cell, x1: Math.min(width, right * cell), y1: Math.min(height, bottom * cell) });
    if (drawings.length > maxDrawings) return null;
  }
  return drawings;
}
