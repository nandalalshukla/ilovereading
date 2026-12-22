import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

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

// Original five-by-seven glyphs for the fixture's uppercase test phrases.
// Hexadecimal rows encode black pixels, with the high bit at the left.
const glyphs = {
  A: '0e11111f111111', B: '1e11111e11111e', C: '0f10101010100f',
  D: '1e11111111111e', E: '1f10101e10101f', G: '0f10101711110f',
  H: '1111111f111111', I: '1f04040404041f', L: '1010101010101f',
  M: '111b1515111111', O: '0e11111111110e',
  P: '1e11111e101010', R: '1e11111e141211', S: '0f10100e01011e',
  T: '1f040404040404', V: '111111110a0a04', ' ': '00000000000000',
};
const scanLines = ['THE RIVER IS CALM', 'THE BRIDGE IS CLEAR'];

function buildScanImage() {
  const pixelScale = 8;
  const xMargin = 28;
  const yMargin = 28;
  const glyphAdvance = 6 * pixelScale;
  const lineAdvance = 12 * pixelScale;
  const width = 2 * xMargin + glyphAdvance * Math.max(...scanLines.map((line) => line.length));
  const height = 2 * yMargin + lineAdvance * (scanLines.length - 1) + 7 * pixelScale;
  const rowBytes = Math.ceil(width / 8);
  const pixels = Buffer.alloc(rowBytes * height, 0xff);

  for (const [lineIndex, line] of scanLines.entries()) {
    for (const [column, letter] of [...line].entries()) {
      const rows = Buffer.from(glyphs[letter], 'hex');
      for (const [row, mask] of rows.entries()) {
        for (let bit = 0; bit < 5; bit += 1) {
          if (!(mask & (1 << (4 - bit)))) continue;
          for (let dy = 0; dy < pixelScale; dy += 1) {
            const y = yMargin + lineIndex * lineAdvance + row * pixelScale + dy;
            for (let dx = 0; dx < pixelScale; dx += 1) {
              const x = xMargin + column * glyphAdvance + bit * pixelScale + dx;
              pixels[y * rowBytes + Math.floor(x / 8)] &= ~(1 << (7 - x % 8));
            }
          }
        }
      }
    }
  }

  const data = deflateSync(pixels).toString('hex') + '>';
  const image = `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${data.length} >>\nstream\n${data}\nendstream`;
  return { image, width, height };
}

const scan = buildScanImage();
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
