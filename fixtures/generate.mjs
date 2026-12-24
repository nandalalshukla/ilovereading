import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, gunzipSync } from 'node:zlib';
import {
  buildCorrupt, buildNovel, buildPassword, buildRotatedCrop, buildTwoColumn, earlierExpectations,
} from './documents.mjs';
import {
  buildAnnotations, buildBorrowedFonts, buildDamaged, buildMarks, buildPhotoText, buildRows, buildScanDrawing,
  buildScanFormats, buildTitles,
} from './edge-cases.mjs';

const outputDirectory = new URL('../apps/web/public/fixtures/', import.meta.url);

function textLine(x, y, size, text) {
  const escaped = text.replaceAll(/([\\()])/g, '\\$1');
  return `BT /F1 ${size} Tf ${x} ${y} Td (${escaped}) Tj ET`;
}

function writePdf(filename, pages, scanImage) {
  const pageRefs = pages.map((_, index) => `${4 + 2 * index} 0 R`).join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageRefs}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [index, page] of pages.entries()) {
    const contents = typeof page === 'string' ? page : page.scanWithText;
    const images = typeof page === 'string' ? '' : ` /XObject << /Scan ${4 + pages.length * 2} 0 R >>`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 600] /Resources << /Font << /F1 3 0 R >>${images} >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(contents)} >>\nstream\n${contents}\nendstream`,
    );
  }
  if (scanImage) objects.push(scanImage);

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f\r\n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n\r\n`).join('');
  pdf += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(new URL(filename, outputDirectory), pdf);
}

writePdf('single-column.pdf', [
  [
    textLine(54, 525, 22, 'A Walk Before Dawn'),
    textLine(54, 477, 12, 'Rain softened the path to the old bridge.'),
    textLine(54, 458, 12, 'Mira stopped to watch the river.'),
  ].join('\n'),
  textLine(54, 525, 12, 'Beyond the bridge, a lamp lit the station.'),
]);

writePdf('academic.pdf', [[
  textLine(36, 535, 20, 'A Study of Two Springs'),
  textLine(36, 476, 12, 'Method and equipment'),
  textLine(264, 476, 12, 'Observations'),
  textLine(36, 457, 12, 'Measure each spring twice.'),
  textLine(264, 457, 12, 'Spring A stretched farther.'),
  '36 274 180 100 re S 36 309 m 216 309 l S 36 340 m 216 340 l S 124 274 m 124 374 l S',
  textLine(46, 351, 12, 'Spring'),
  textLine(134, 351, 12, 'Length'),
  textLine(46, 320, 12, 'A'),
  textLine(134, 320, 12, '10 cm'),
  textLine(46, 286, 12, 'B'),
  textLine(134, 286, 12, '7 cm'),
  '0.25 0.43 0.65 rg 282 285 20 66 re f 315 285 20 46 re f 0 g',
  textLine(264, 261, 12, 'Figure 1. Relative lengths.'),
  textLine(36, 188, 15, 'F = k x'),
].join('\n')]);

function readScanPixels() {
  const source = new URL('./clean-print.pgm.gz', import.meta.url);
  const pgm = gunzipSync(readFileSync(source));
  const header = /^P5\n([0-9]+) ([0-9]+)\n255\n/.exec(pgm.subarray(0, 32).toString('ascii'));
  if (!header) throw new Error('The OCR fixture raster must be an 8-bit grayscale PGM.');
  const width = Number(header[1]);
  const height = Number(header[2]);
  const pixels = pgm.subarray(header[0].length);
  if (pixels.length !== width * height) {
    throw new Error('The OCR fixture raster has incorrect dimensions.');
  }
  return { pixels, width, height };
}

function buildScanImage({ pixels, width, height }) {
  const data = deflateSync(pixels).toString('hex') + '>';
  const image = `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${data.length} >>\nstream\n${data}\nendstream`;
  return { image, width, height };
}

function rotateClockwise({ pixels, width, height }) {
  const rotated = Buffer.alloc(pixels.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      rotated[x * height + (height - 1 - y)] = pixels[y * width + x];
    }
  }
  return { pixels: rotated, width: height, height: width };
}

function addScannerNoise({ pixels, width, height }) {
  const noisy = Buffer.alloc(pixels.length);
  let seed = 0x54aa91c9;
  for (let y = 0; y < height; y += 1) {
    // Slightly darker near the edge of the paper, with faded dark ink.
    const paper = 212 + Math.floor(28 * y / (height - 1));
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const brightness = 36 + Math.floor((paper - 36) * pixels[index] / 255);
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const speckled = (seed >>> 24) < 3;
      noisy[index] = speckled ? Math.min(brightness, 128 + ((seed >>> 16) & 63)) : brightness;
    }
  }
  return { pixels: noisy, width, height };
}

const scanPixels = readScanPixels();
const scan = buildScanImage(scanPixels);
const displayedWidth = 406;
const displayedHeight = displayedWidth * scan.height / scan.width;
const rasterBlock = `q ${displayedWidth} 0 0 ${displayedHeight.toFixed(3)} 37 350 cm /Scan Do Q`;

writePdf('clean-scan.pdf', [{ scanWithText: rasterBlock }], scan.image);
writePdf('mixed-scan.pdf', [
  textLine(54, 525, 14, 'The station is open.'),
  { scanWithText: rasterBlock },
  { scanWithText: [textLine(54, 525, 18, 'Field notes'), rasterBlock].join('\n') },
  '',
], scan.image);

const sideways = buildScanImage(rotateClockwise(scanPixels));
const sidewaysHeight = 406;
const sidewaysWidth = (sidewaysHeight * sideways.width / sideways.height).toFixed(3);
const sidewaysBlock = `q ${sidewaysWidth} 0 0 ${sidewaysHeight} 188 97 cm /Scan Do Q`;
writePdf('rotated-scan.pdf', [{ scanWithText: sidewaysBlock }], sideways.image);

const noisy = buildScanImage(addScannerNoise(scanPixels));
writePdf('noisy-scan.pdf', [{ scanWithText: rasterBlock }], noisy.image);

const documents = {
  'novel.pdf': buildNovel(),
  'two-column.pdf': buildTwoColumn(),
  'rotated-crop.pdf': buildRotatedCrop(),
  'password.pdf': buildPassword(),
  'corrupt.pdf': buildCorrupt(),
  'annotations.pdf': buildAnnotations(),
  'damaged.pdf': buildDamaged(),
  'photo-text.pdf': buildPhotoText(),
  'rows.pdf': buildRows(),
  'marks.pdf': buildMarks(),
  'titles.pdf': buildTitles(),
  'scan-drawing.pdf': buildScanDrawing(scanPixels),
  'scan-formats.pdf': buildScanFormats(),
  'borrowed-fonts.pdf': buildBorrowedFonts(),
};
const expectedDirectory = new URL('./expected/', import.meta.url);
mkdirSync(expectedDirectory, { recursive: true });
for (const [filename, { bytes }] of Object.entries(documents)) writeFileSync(new URL(filename, outputDirectory), bytes);
for (const expected of [...earlierExpectations, ...Object.values(documents).map(({ expected }) => expected)]) {
  const filename = expected.fixture.replace(/\.pdf$/, '.json');
  writeFileSync(new URL(filename, expectedDirectory), `${JSON.stringify(expected, null, 2)}\n`);
}
