import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { breakLines, buildPdf, firstExtraObject, measure, showText } from './typeset.mjs';

// Small documents for content that used to disappear without a trace. Each builder returns
// the PDF and the truth, both written from the same authored text.

const [width, height] = [360, 540];
const media = [0, 0, width, height];
const [left, column, size, leading] = [54, 252, 12, 17];
const round = (value) => Number(value.toFixed(4));
/** [left, bottom, right, top] in PDF units as fractions from the top-left corner. */
const canonical = ([x0, y0, x1, y1]) => [round(x0 / width), round(1 - y1 / height), round(x1 / width), round(1 - y0 / height)];

/** Sets a paragraph and returns its operators and the baseline below it. */
function setParagraph(text, y, { x = left, width: room = column } = {}) {
  const lines = breakLines(text, { width: room, size, justify: false });
  return {
    operators: lines.map((line, index) => showText(line.text, { x, y: y - index * leading, size })),
    next: y - lines.length * leading,
  };
}

const paragraph = (pageIndex, text, styles) => ({ type: 'paragraph', pageIndex, text, ...(styles ? { styles } : {}) });
const heading = (pageIndex, text) => ({ type: 'heading', pageIndex, text });
const wholePage = (pageIndex) => ({ type: 'region', kind: 'page', pageIndex, bbox: [0, 0, 1, 1], contains: [] });

function finish(fixture, pages, expected, extra = []) {
  return {
    bytes: buildPdf(pages, undefined, extra),
    expected: { fixture, pages: pages.length, excluded: [], warnings: {}, ...expected },
  };
}

const lease = 'The tenant rents the upper floor of the mill from the first day of June. The rent is written in the field below.';
const visit = 'The plan of the mill is kept at the town hall, where anyone may ask to see it.';

/** A filled field on page 1. Page 2 has only a link, which every reader can do without. */
export function buildAnnotations() {
  const first = firstExtraObject(2);
  const appearance = '/Tx BMC q BT /F1 12 Tf 0 g 4 6 Td (420 a month) Tj ET Q EMC';
  const extra = [
    { head: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (rent) /V (420 a month) /F 4 /DA (/F1 12 Tf 0 g) /Rect [54 380 194 400] /AP << /N ${first + 1} 0 R >> >>` },
    { stream: Buffer.from(appearance, 'latin1'), entries: '/Type /XObject /Subtype /Form /BBox [0 0 140 20] /Resources << /Font << /F1 3 0 R >> >> ' },
    { head: '<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [54 440 306 470] /A << /S /URI /URI (https://example.com/mill) >> >>' },
  ];
  const pages = [lease, visit].map((text, index) => ({
    content: setParagraph(text, 460).operators.join('\n'), media, annotations: [index === 0 ? first : first + 2],
  }));
  return finish('annotations.pdf', pages, {
    blocks: [
      paragraph(0, lease),
      { type: 'region', kind: 'figure', pageIndex: 0, bbox: canonical([54, 380, 194, 400]), contains: ['420 a month'], loss: 'annotation' },
      paragraph(1, visit),
    ],
    warnings: { 0: ['annotations-not-in-text'] },
  }, extra);
}

const kept = 'This page arrived in one piece.';
const cut = 'The ferryman counted the coins twice, and then a third time because the light was poor.';

/** One sound page, one that cannot be decoded, one that is blank on purpose and one cut off in the middle. */
export function buildDamaged() {
  const sound = setParagraph(kept, 460).operators.join('\n');
  const long = [cut, cut, cut].map((text, index) => setParagraph(text, 460 - index * 80).operators.join('\n')).join('\n');
  // Stored blocks keep the text legible in the file, so the visible part does not depend on the zlib version.
  const first = Buffer.from(setParagraph(cut, 460).operators.join('\n') + '\n', 'latin1');
  const missing = Buffer.from(long, 'latin1');
  const block = (data, length, last) => {
    const header = Buffer.from([last ? 1 : 0, 0, 0, 0, 0]);
    header.writeUInt16LE(length, 1);
    header.writeUInt16LE(length ^ 0xffff, 3);
    return Buffer.concat([header, data]);
  };
  const broken = Buffer.concat([Buffer.from([0x78, 0x9c]), block(first, first.length, false), block(missing.subarray(0, 20), missing.length, true)]);
  const pages = [
    { content: sound, media },
    { content: 'this is not compressed data', media, filter: 'FlateDecode' },
    { content: '', media },
    { content: broken.toString('latin1'), media, filter: 'FlateDecode' },
  ];
  return finish('damaged.pdf', pages, {
    blocks: [paragraph(0, kept), { ...wholePage(1), loss: 'content' }, paragraph(3, cut), { ...wholePage(3), loss: 'content' }],
    warnings: { 1: ['page-damaged'], 3: ['page-damaged'] },
  });
}

const overPhoto = 'The harbour lies open to the north, and in winter the ice reaches the first of the wooden piers. ' +
  'Boats are drawn up on the shingle until March, when the days grow longer.';
const underPhoto = 'The photograph was taken from the lighthouse.';

/** Prose printed on a photograph. The words are digital, so the picture is not a scan of them. */
export function buildPhotoText() {
  const [columns, rows] = [36, 27];
  const pixels = Buffer.from(Array.from({ length: columns * rows }, (_, index) =>
    150 + Math.round(60 * Math.sin((index % columns) / 4) * Math.cos(Math.floor(index / columns) / 5))));
  const photo = [36, 260, 324, 480];
  const text = setParagraph(overPhoto, 440);
  const content = [
    `q ${photo[2] - photo[0]} 0 0 ${photo[3] - photo[1]} ${photo[0]} ${photo[1]} cm /Photo Do Q`,
    ...text.operators, ...setParagraph(underPhoto, 200).operators,
  ].join('\n');
  return finish('photo-text.pdf', [{ content, media, images: { Photo: firstExtraObject(1) } }], {
    blocks: [
      { type: 'region', kind: 'figure', pageIndex: 0, bbox: canonical(photo), contains: [] },
      paragraph(0, overPhoto), paragraph(0, underPhoto),
    ],
  }, [{
    stream: pixels,
    entries: `/Type /XObject /Subtype /Image /Width ${columns} /Height ${rows} /ColorSpace /DeviceGray /BitsPerComponent 8 `,
  }]);
}

const terms = [
  ['Adit', 'A level passage into a mine, cut from the side of the hill.'],
  ['Bilge', 'The lowest part inside a ship, where water collects and is pumped out.'],
  ['Coping', 'The top course of a wall, sloped so that the rain runs off it.'],
  ['Dormer', 'An upright window in a sloping roof, with a small roof of its own.'],
];
const prices = [['Bread', '2.40'], ['Butter', '3.10'], ['Smoked herring', '5.75'], ['Tea', '1.90']];

/** Terms beside their definitions on page 1, names beside prices on page 2. */
export function buildRows() {
  const glossary = [];
  let y = 460;
  for (const [term, meaning] of terms) {
    const definition = setParagraph(meaning, y, { x: 150, width: 156 });
    glossary.push(showText(term, { x: left, y, size, font: 'bold' }), ...definition.operators);
    y = definition.next - 8;
  }
  const list = prices.flatMap(([name, price], row) => [
    showText(name, { x: left, y: 460 - row * 20, size }),
    showText(price, { x: 260 - measure(price, size), y: 460 - row * 20, size }),
  ]);
  const last = 460 - (prices.length - 1) * 20;
  return finish('rows.pdf', [{ content: glossary.join('\n'), media }, { content: list.join('\n'), media }], {
    blocks: [
      ...terms.flatMap(([term, meaning]) => [paragraph(0, term), paragraph(0, meaning)]),
      { type: 'region', kind: 'table', pageIndex: 1, bbox: canonical([left, last, 260, 468]), contains: prices.flat() },
    ],
  });
}

const rules = 'These rules were written for the keepers of the northern lights. They were last changed in the spring, ' +
  'and the old wording is crossed out so that nobody has to guess what was meant.';

/** Raised, lowered and crossed-out text, a fraction in a sentence, tick boxes and drawn bullets. */
export function buildMarks() {
  const content = [];
  const blocks = [heading(0, 'Marks That Matter')];
  content.push(showText('Marks That Matter', { x: left, y: 476, size: 20, font: 'bold' }));
  /** Parts are plain words or { raise | lower | crossed }. Returns where the line ends. */
  const line = (parts, y) => {
    let x = left;
    let text = '';
    const styles = [];
    for (const part of parts) {
      const value = part.raise ?? part.lower ?? part.crossed ?? part;
      const small = part.raise !== undefined || part.lower !== undefined;
      const partSize = small ? 8 : size;
      content.push(showText(value, { x, y: y + (part.raise ? 5 : part.lower ? -2 : 0), size: partSize }));
      const end = x + measure(value, partSize);
      if (part.crossed) content.push(`0.7 w ${x} ${y + 3.3} m ${end.toFixed(3)} ${y + 3.3} l S`);
      if (small || part.crossed) styles.push({ kind: part.raise ? 'superscript' : part.lower ? 'subscript' : 'strike', text: value });
      text += value;
      x = end;
    }
    return { x, block: paragraph(0, text, styles) };
  };
  const intro = setParagraph(rules, 446);
  content.push(...intro.operators);
  blocks.push(paragraph(0, rules));
  blocks.push(line(['The lamp holds 10', { raise: '4' }, ' grains of salt in H', { lower: '2' }, 'O.'], intro.next - 11).block);
  blocks.push(line(['The keeper ', { crossed: 'may' }, ' must lock the gate.'], intro.next - 39).block);

  // "Add 3/4 cup of oil." with a drawn fraction bar.
  const level = intro.next - 71;
  const before = line(['Add '], level);
  const [center, bar] = [before.x + 6, level + 3];
  content.push(showText('3', { x: center - measure('3', 9) / 2, y: bar + 2.5, size: 9 }));
  content.push(showText('4', { x: center - measure('4', 9) / 2, y: bar - 8, size: 9 }));
  content.push(`0.6 w ${(center - 4).toFixed(3)} ${bar} m ${(center + 4).toFixed(3)} ${bar} l S`);
  content.push(showText('cup of oil.', { x: center + 9, y: level, size }));
  blocks.push({
    ...paragraph(0, 'Add cup of oil.'),
    inline: [{ kind: 'fraction', before: 'cup of oil.', bbox: canonical([center - 4, bar - 7, center + 4, bar + 8]), text: '3/4' }],
  });

  for (const [index, [text, ticked]] of [['The gas is off', true], ['The doors are locked', false], ['The lamp is lit', true]].entries()) {
    const y = 280 - index * 20;
    content.push(`0.8 w ${left} ${y - 1} 9 9 re S`);
    if (ticked) content.push(`1.2 w ${left + 2} ${y + 3} m ${left + 4} ${y + 1} l ${left + 7} ${y + 6} l S`);
    content.push(showText(text, { x: left + 16, y, size }));
    blocks.push({ type: 'listItem', pageIndex: 0, text, inline: [{ kind: 'mark', before: text, bbox: canonical([left, y - 1, left + 9, y + 8]) }] });
  }
  for (const [index, text] of ['A coil of rope', 'A tin of paraffin', 'A spare wick'].entries()) {
    const y = 200 - index * 20;
    content.push(`${left + 2} ${y + 2} 4 4 re f`, showText(text, { x: left + 16, y, size }));
    blocks.push({ type: 'listItem', pageIndex: 0, text });
  }
  return finish('marks.pdf', [{ content: content.join('\n'), media }], { blocks, omitted: ['bullet', 'bullet', 'bullet'] });
}

const questions = [
  'Describe the harbour as the keeper would have seen it on a clear morning in June.',
  'Explain why the ferry could not leave before the fog had lifted from the water.',
  'Compare the two accounts of the storm and say which of them you believe.',
];

/** Pages with a text of their own. Their numbered titles look like running headers and are not. */
export function buildTitles() {
  const pages = questions.map((text, index) => ({
    content: [
      showText(`Question ${index + 1}`, { x: left, y: 490, size }), ...setParagraph(text, 440).operators,
      showText(String(index + 1), { x: 177, y: 40, size: 9 }),
    ].join('\n'),
    media,
  }));
  pages.push({ content: showText('Notes', { x: left, y: 490, size }), media });
  return finish('titles.pdf', pages, {
    blocks: [
      ...questions.flatMap((text, index) => [paragraph(index, `Question ${index + 1}`), paragraph(index, text)]),
      paragraph(3, 'Notes'),
    ],
    excluded: questions.map((_, pageIndex) => ({ pageIndex, reason: 'page-number', text: String(pageIndex + 1) })),
  });
}

/**
 * A scan with a drawing above and below its two lines. Page 1 has no text layer. Page 2
 * repeats it with an invisible one, as scanning software writes it.
 */
export function buildScanDrawing({ pixels, width: textWidth, height: textHeight }) {
  const [columns, rows] = [1000, 1500];
  const [textLeft, textTop] = [44, 620];
  const page = Buffer.alloc(columns * rows, 255);
  for (let y = 0; y < textHeight; y += 1) pixels.copy(page, (textTop + y) * columns + textLeft, y * textWidth, (y + 1) * textWidth);
  const drawings = [[150, 120, 650, 420], [350, 1100, 850, 1400]];
  for (const [x0, y0, x1, y1] of drawings) {
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const frame = Math.min(x - x0, x1 - 1 - x, y - y0, y1 - 1 - y) < 5;
        const diagonal = Math.abs((x - x0) * (y1 - y0) - (y - y0) * (x1 - x0)) < 5 * (x1 - x0);
        if (frame || diagonal) page[y * columns + x] = 30;
      }
    }
  }
  // Baseline, start and end of each line in pixels of the text raster.
  const lines = [
    { text: 'THE RIVER IS CALM', baseline: 84, from: 28, to: 645 },
    { text: 'THE BRIDGE IS CLEAR', baseline: 175, from: 28, to: 729 },
  ];
  const points = width / columns;
  const layer = lines.map(({ text, baseline, from, to }) => {
    const stretch = (to - from) * points / measure(text, 25) * 100;
    const [x, y] = [(textLeft + from) * points, height - (textTop + baseline) * points];
    return `BT 3 Tr /F1 25 Tf ${stretch.toFixed(2)} Tz ${x.toFixed(2)} ${y.toFixed(2)} Td (${text}) Tj ET`;
  });
  const picture = `q ${width} 0 0 ${height} 0 0 cm /Scan Do Q`;
  const images = { Scan: firstExtraObject(2) };
  const boxes = drawings.map(([x0, y0, x1, y1]) => [x0 / columns, y0 / rows, x1 / columns, y1 / rows].map(round));
  const drawing = (index) => ({ type: 'region', kind: 'unknown', pageIndex: 1, bbox: boxes[index], contains: [] });
  return finish('scan-drawing.pdf', [
    { content: picture, media, images }, { content: [picture, ...layer].join('\n'), media, images },
  ], {
    blocks: [wholePage(0), drawing(0), paragraph(1, lines.map(({ text }) => text).join(' ')), drawing(1)],
    warnings: { 0: ['ocr-required'] }, omitted: ['text-background'],
  }, [{
    stream: deflateSync(page, { level: 9 }),
    entries: `/Type /XObject /Subtype /Image /Width ${columns} /Height ${rows} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode `,
  }]);
}

/** One black-and-white picture as a JBIG2 stream: page information, a region coded like a fax, and the end. */
function wrapJbig2(data, columns, rows) {
  const segment = (number, type, content) => {
    const head = Buffer.alloc(11);
    head.writeUInt32BE(number, 0);
    head[4] = type;
    head[6] = 1;
    head.writeUInt32BE(content.length, 7);
    return Buffer.concat([head, content]);
  };
  const size = Buffer.alloc(8);
  size.writeUInt32BE(columns, 0);
  size.writeUInt32BE(rows, 4);
  return Buffer.concat([
    segment(0, 48, Buffer.concat([size, Buffer.alloc(11)])),
    // The byte after the position selects the fax coding.
    segment(1, 38, Buffer.concat([size, Buffer.alloc(9), Buffer.from([1]), data])),
    segment(2, 49, Buffer.alloc(0)),
  ]);
}

const hurry = 'The clerk scanned this sheet in a hurry, and half of the picture never arrived.';

/** The clean scan as JPEG 2000, as JBIG2 and as a fax-coded A4 page at 600 dpi. The last picture is cut off. */
export function buildScanFormats() {
  const read = (name) => readFileSync(new URL(`./scans/${name}`, import.meta.url));
  const [columns, rows, largeColumns, largeRows] = [912, 232, 4960, 7016];
  const jpeg2000 = read('clean-print.jp2');
  const image = (across, down, rest, stream) =>
    ({ stream, entries: `/Type /XObject /Subtype /Image /Width ${across} /Height ${down} ${rest} ` });
  const blackAndWhite = '/ColorSpace /DeviceGray /BitsPerComponent 1';
  const first = firstExtraObject(4);
  const { operators, next } = setParagraph(hurry, 460);
  const page = (number, box, text = []) => ({
    content: [...text, `q ${box[2] - box[0]} 0 0 ${box[3] - box[1]} ${box[0]} ${box[1]} cm /Scan Do Q`].join('\n'),
    media, images: { Scan: first + number },
  });
  const small = [20, 300, width - 20, 381];
  const cut = [left, next - 80, left + column, next];
  return finish('scan-formats.pdf', [
    page(0, small), page(1, small), { ...page(2, [0, 0, 595, 842]), media: [0, 0, 595, 842] }, page(3, cut, operators),
  ], {
    blocks: [
      wholePage(0), wholePage(1), wholePage(2), paragraph(3, hurry),
      { type: 'region', kind: 'figure', pageIndex: 3, bbox: canonical(cut), contains: [], loss: 'picture' },
    ],
    warnings: { 0: ['ocr-required'], 1: ['ocr-required'], 2: ['ocr-required'], 3: ['graphics-omitted'] },
  }, [
    image(columns, rows, '/Filter /JPXDecode', jpeg2000),
    image(columns, rows, `${blackAndWhite} /Filter /JBIG2Decode`, wrapJbig2(read('clean-print.g4'), columns, rows)),
    image(largeColumns, largeRows, `${blackAndWhite} /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns ${largeColumns} /Rows ${largeRows} >>`, read('clean-print-600dpi.g4')),
    image(columns, rows, '/Filter /JPXDecode', jpeg2000.subarray(0, Math.floor(jpeg2000.length / 3))),
  ]);
}

/**
 * Text that only files shipped beside PDF.js can name: a Japanese character map and the Symbol
 * font. The PDF embeds neither, as older office programs left them out.
 */
export function buildBorrowedFonts() {
  const first = firstExtraObject(2);
  const bridge = '昨年の冬、古い橋が大水で壊れた。';
  // The same words in Shift JIS, which the character map 90ms-RKSJ-H reads.
  const encoded = '8df0944e82cc937e81418cc382a28bb482aa91e5908582c589f382ea82bd8142';
  const angles = 'The angles of the roof are called ';
  const line = { x: left, y: 460, size };
  return finish('borrowed-fonts.pdf', [
    { content: `BT /J1 ${size} Tf ${left} 460 Td <${encoded}> Tj ET`, media, fonts: { J1: first } },
    { content: `${showText(angles, line)}\nBT /S1 ${size} Tf ${(left + measure(angles, size)).toFixed(2)} 460 Td (abg) Tj ET`, media, fonts: { S1: first + 3 } },
  ], { blocks: [paragraph(0, bridge), paragraph(1, `${angles}αβγ`)] }, [
    { head: `<< /Type /Font /Subtype /Type0 /BaseFont /MS-Mincho /Encoding /90ms-RKSJ-H /DescendantFonts [${first + 1} 0 R] >>` },
    { head: `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /MS-Mincho /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 /FontDescriptor ${first + 2} 0 R >>` },
    { head: '<< /Type /FontDescriptor /FontName /MS-Mincho /Flags 4 /FontBBox [0 -136 1000 859] /ItalicAngle 0 /Ascent 859 /Descent -140 /CapHeight 700 /StemV 80 >>' },
    { head: '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>' },
  ]);
}
