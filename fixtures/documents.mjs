import { Buffer } from 'node:buffer';
import * as novel from './content/novel.mjs';
import * as paper from './content/two-column.mjs';
import { standardSecurity } from './security.mjs';
import { breakLines, buildPdf, measure, plain, showText, withLigatures } from './typeset.mjs';

const round = (value) => Number(value.toFixed(4));

/** [left, top, right, bottom] in points from the top-left corner, as canonical fractions. */
const canonical = ([x0, y0, x1, y1], width, height) =>
  [round(x0 / width), round(y0 / height), round(x1 / width), round(y1 / height)];

export function buildNovel() {
  const [width, height] = [360, 540];
  const [left, measureWidth, size, leading] = [54, 252, 12, 17];
  const [firstLine, lastLine] = [height - 84, 76];
  const pages = [];
  const excluded = [];
  const blocks = [];
  const hyphenation = { joined: [], kept: [] };
  let y;
  let header = '';
  const line = (text, options) => {
    const { size: lineSize, font } = options;
    const set = withLigatures(text);
    const x = options.x ?? left + (measureWidth - measure(set, lineSize, font)) / 2;
    pages.at(-1).push(showText(set, { ...options, x }));
  };
  const newPage = (opening) => {
    pages.push([]);
    const pageIndex = pages.length - 1;
    const number = String(pageIndex + 1);
    y = firstLine;
    if (!opening) {
      const text = pageIndex % 2 === 1 ? novel.title : header;
      line(text, { y: height - 46, size: 9, font: 'italic' });
      excluded.push({ pageIndex, reason: 'running-header', text });
    }
    line(number, { y: 40, size: 9 });
    excluded.push({ pageIndex, reason: 'page-number', text: number });
  };

  // A sparse title page without header or number.
  pages.push([]);
  line(novel.title, { y: 360, size: 24, font: 'bold' });
  line(novel.subtitle, { y: 326, size: 12, font: 'italic' });
  blocks.push({ type: 'heading', level: 1, pageIndex: 0, text: novel.title });
  blocks.push({ type: 'paragraph', pageIndex: 0, text: novel.subtitle });

  for (const chapter of novel.chapters) {
    header = chapter.name;
    newPage(true);
    y = height - 120;
    line(chapter.label, { y, size: 13, font: 'bold' });
    line(chapter.name, { y: y - 30, size: 18, font: 'bold' });
    blocks.push({ type: 'heading', pageIndex: pages.length - 1, text: chapter.label });
    blocks.push({ type: 'heading', pageIndex: pages.length - 1, text: chapter.name });
    y -= 78;
    for (const [index, paragraph] of chapter.paragraphs.entries()) {
      const lines = breakLines(paragraph, { width: measureWidth, size, indent: index === 0 ? 0 : 18 });
      const start = { type: 'paragraph', pageIndex: 0, text: plain(paragraph) };
      for (const [number, { text, indent, wordSpacing, ending }] of lines.entries()) {
        if (y < lastLine) newPage(false);
        if (number === 0) start.pageIndex = pages.length - 1;
        pages.at(-1).push(showText(text, { x: left + indent, y, size, wordSpacing }));
        if (ending === 'hyphen' || ending === 'compound') {
          const next = lines[number + 1].text.split(' ')[0];
          hyphenation[ending === 'hyphen' ? 'joined' : 'kept'].push(`${text.split(' ').at(-1)}|${next}`
            .replaceAll('\u0001', 'fi').replaceAll('\u0002', 'fl'));
        }
        y -= leading;
      }
      blocks.push(start);
    }
  }
  return {
    bytes: buildPdf(pages.map((content) => ({ content: content.join('\n'), media: [0, 0, width, height] }))),
    expected: { fixture: 'novel.pdf', pages: pages.length, blocks, excluded, warnings: {}, hyphenation, marked: novel.chapters.flatMap(({ paragraphs }) => paragraphs) },
  };
}

export function buildTwoColumn() {
  const [width, height] = [468, 648];
  const [size, leading, columnWidth] = [10, 12.5, 186];
  const columns = [40, 242];
  const bottom = 52;
  const pages = [];
  const blocks = [];
  let column = 0;
  let y = 0;
  let top = 0;
  const draw = (operators) => pages.at(-1).push(operators);
  const text = (value, options) => draw(showText(withLigatures(value), options));
  const advance = () => {
    if (column === 0 && pages.length > 0) column = 1;
    else {
      pages.push([]);
      column = 0;
      top = height - 56;
    }
    y = top;
  };
  const reserve = (space) => { if (y - space < bottom) advance(); };
  const region = (kind, box, contains) => {
    const [x0, high, x1, low] = box;
    blocks.push({
      type: 'region', kind, pageIndex: pages.length - 1, contains,
      bbox: canonical([x0, height - high, x1, height - low], width, height),
    });
  };
  const writers = {
    heading({ text: value }) {
      reserve(leading * 4);
      if (y !== top) y -= 7;
      text(value, { x: columns[column], y, size: 12, font: 'bold' });
      blocks.push({ type: 'heading', pageIndex: pages.length - 1, text: value });
      y -= leading + 5;
    },
    paragraph({ text: value }, type = 'paragraph') {
      const hanging = type === 'listItem' ? 9 : 0;
      const block = { type, pageIndex: -1, text: plain(value) };
      const lines = breakLines(value, {
        width: columnWidth - hanging, size, indent: hanging ? -hanging : 0, justify: type !== 'caption',
      });
      if (type === 'caption') reserve(leading * 6);
      for (const [index, line] of lines.entries()) {
        reserve(0);
        if (index === 0) block.pageIndex = pages.length - 1;
        text(line.text, {
          x: columns[column] + (index === 0 ? 0 : hanging), y, size, wordSpacing: line.wordSpacing,
          font: type === 'caption' ? 'italic' : 'regular',
        });
        y -= leading;
      }
      y -= 5;
      blocks.push(block);
    },
    listItem: (item) => writers.paragraph(item, 'listItem'),
    caption: (item) => writers.paragraph(item, 'caption'),
    equation({ tokens }) {
      reserve(leading * 3);
      y -= 6;
      let x = columns[column] + 62;
      const start = x;
      for (const token of tokens) {
        const raised = /\d/.test(token);
        const [tokenSize, font] = [raised ? 7 : 11, token === '=' ? 'regular' : 'italic'];
        text(token, { x, y: raised ? y + 4 : y, size: tokenSize, font });
        x += measure(token, tokenSize, font) + (token === 'w' ? 0.5 : 4);
      }
      region('equation', [start, y + 9, x - 4, y - 3], tokens);
      y -= leading + 8;
    },
    table({ rows }) {
      const rowHeight = 17;
      const tableHeight = rows.length * rowHeight;
      reserve(tableHeight + leading);
      const x = columns[column];
      const high = y + 9;
      const cellWidth = columnWidth / rows[0].length;
      draw(`0.6 w ${x} ${high - tableHeight} ${columnWidth} ${tableHeight} re S`);
      for (let index = 1; index < rows.length; index += 1) {
        draw(`${x} ${high - index * rowHeight} m ${x + columnWidth} ${high - index * rowHeight} l S`);
      }
      for (let index = 1; index < rows[0].length; index += 1) {
        draw(`${x + index * cellWidth} ${high - tableHeight} m ${x + index * cellWidth} ${high} l S`);
      }
      for (const [index, cells] of rows.entries()) {
        for (const [cell, value] of cells.entries()) {
          text(value, { x: x + cell * cellWidth + 6, y: high - index * rowHeight - 12, size, font: index === 0 ? 'bold' : 'regular' });
        }
      }
      region('table', [x, high, x + columnWidth, high - tableHeight], rows.flat());
      y = high - tableHeight - 17;
    },
    figure({ labels }) {
      const chartHeight = 80;
      reserve(chartHeight + leading * 3);
      const x = columns[column] + 30;
      const base = y - chartHeight + 6;
      draw(`0.8 w ${x} ${base + chartHeight - 6} m ${x} ${base} l ${x + 130} ${base} l S`);
      draw(`0.25 0.43 0.65 rg ${x + 20} ${base} 30 66 re f ${x + 76} ${base} 30 32 re f 0 g`);
      labels.slice(0, 3).forEach((label, index) => text(label, { x: x - 9, y: base + index * 33 - 2, size: 8 }));
      labels.slice(3).forEach((label, index) => text(label, { x: x + 22 + index * 56, y: base - 10, size: 8 }));
      region('figure', [x - 9, base + chartHeight - 6, x + 130, base - 12], labels);
      y = base - 30;
    },
  };

  pages.push([]);
  y = height - 60;
  for (const line of breakLines(paper.title, { width: 380, size: 18, font: 'bold', justify: false })) {
    text(line.text, { x: (width - measure(line.text, 18, 'bold')) / 2, y, size: 18, font: 'bold' });
    y -= 22;
  }
  blocks.push({ type: 'heading', level: 1, pageIndex: 0, text: paper.title });
  y -= 2;
  text(paper.author, { x: (width - measure(withLigatures(paper.author), 10, 'italic')) / 2, y, size: 10, font: 'italic' });
  blocks.push({ type: 'paragraph', pageIndex: 0, text: paper.author });
  y -= 26;
  text('Abstract', { x: (width - measure('Abstract', 11, 'bold')) / 2, y, size: 11, font: 'bold' });
  blocks.push({ type: 'heading', pageIndex: 0, text: 'Abstract' });
  y -= 16;
  for (const line of breakLines(paper.abstract, { width: 340, size: 10 })) {
    text(line.text, { x: 64, y, size: 10, wordSpacing: line.wordSpacing });
    y -= leading;
  }
  blocks.push({ type: 'paragraph', pageIndex: 0, text: plain(paper.abstract) });
  y -= 14;
  top = y;
  for (const item of paper.body) writers[item.type](item);

  return {
    bytes: buildPdf(pages.map((content) => ({ content: content.join('\n'), media: [0, 0, width, height] }))),
    expected: {
      fixture: 'two-column.pdf', pages: pages.length, blocks, excluded: [], warnings: {},
      marked: paper.body.flatMap(({ text: value }) => value ? [value] : []),
    },
  };
}

const rotatedPages = [
  {
    rotate: 90,
    heading: 'Sideways Atlas',
    paragraphs: [
      'This page is stored on its side and turned upright by the viewer. A reader should never notice, because the words still run from left to right.',
      'The crop box also starts away from the corner of the sheet, so every position has to be measured from the visible edge.',
    ],
  },
  {
    rotate: 270,
    heading: 'The Other Way Round',
    paragraphs: ['Here the sheet was turned in the opposite direction. The first line is still the first line, and the last line is still the last.'],
  },
  {
    rotate: 180,
    heading: 'Upside Down',
    paragraphs: ['This sheet went through the machine feet first. The viewer turns it over, and the sentence reads as it was written.'],
  },
  {
    rotate: 0,
    heading: 'Only Cropped',
    paragraphs: ['Nothing is rotated here. The margin outside the crop box holds a printer’s note that readers should not see.'],
  },
];

export function buildRotatedCrop() {
  const crop = [72, 40, 472, 600];
  const [cropWidth, cropHeight] = [crop[2] - crop[0], crop[3] - crop[1]];
  const blocks = [];
  const pages = rotatedPages.map(({ rotate, heading, paragraphs }, pageIndex) => {
    // [visible x from the left, visible y from the top] to PDF user space.
    const place = {
      0: (x, y) => [crop[0] + x, crop[3] - y],
      90: (x, y) => [crop[0] + y, crop[1] + x],
      180: (x, y) => [crop[2] - x, crop[1] + y],
      270: (x, y) => [crop[2] - y, crop[3] - x],
    }[rotate];
    const matrix = { 0: [1, 0, 0, 1], 90: [0, 1, -1, 0], 180: [-1, 0, 0, -1], 270: [0, -1, 1, 0] }[rotate];
    const visibleWidth = rotate % 180 === 0 ? cropWidth : cropHeight;
    const content = [];
    const write = (value, left, top, options) => {
      const [x, y] = place(left, top);
      content.push(showText(withLigatures(value), { x, y, matrix, ...options }));
    };
    write(heading, 48, 70, { size: 20, font: 'bold' });
    blocks.push({ type: 'heading', pageIndex, text: heading });
    let top = 112;
    for (const paragraph of paragraphs) {
      for (const line of breakLines(paragraph, { width: visibleWidth - 96, size: 12 })) {
        write(line.text, 48, top, { size: 12, wordSpacing: line.wordSpacing });
        top += 17;
      }
      top += 12;
      blocks.push({ type: 'paragraph', pageIndex, text: paragraph });
    }
    const corners = [place(60, top + 10), place(60 + 90, top + 70)];
    const [x0, x1] = corners.map(([x]) => x).sort((a, b) => a - b);
    const [y0, y1] = corners.map(([, y]) => y).sort((a, b) => a - b);
    content.push(`0.25 0.43 0.65 rg ${x0} ${y0} ${x1 - x0} ${y1 - y0} re f 0 g`);
    blocks.push({
      type: 'region', kind: 'figure', pageIndex, contains: [],
      bbox: canonical([x0 - crop[0], crop[3] - y1, x1 - crop[0], crop[3] - y0], cropWidth, cropHeight),
    });
    content.push(showText('PRINTER PROOF 7', { x: 80, y: 18, size: 9 }));
    return { content: content.join('\n'), media: [0, 0, 540, 660], crop, rotate };
  });
  return {
    bytes: buildPdf(pages),
    expected: { fixture: 'rotated-crop.pdf', pages: pages.length, blocks, excluded: [], warnings: {}, absent: ['PRINTER PROOF 7'] },
  };
}

export const password = 'lantern';

export function buildPassword() {
  const heading = 'The Locked Drawer';
  const paragraph = 'The key was under the clock, which is the first place anyone would look and the last place anyone did.';
  const content = [showText(heading, { x: 54, y: 440, size: 20, font: 'bold' })];
  for (const [index, line] of breakLines(paragraph, { width: 252, size: 12 }).entries()) {
    content.push(showText(line.text, { x: 54, y: 400 - index * 17, size: 12, wordSpacing: line.wordSpacing }));
  }
  return {
    bytes: buildPdf([{ content: content.join('\n'), media: [0, 0, 360, 540] }], standardSecurity(password, 'lantern-owner')),
    expected: {
      // PDF.js encrypts the copy that is checked for damage again.
      fixture: 'password.pdf', password, pages: 1, excluded: [], warnings: { 0: ['damage-unchecked'] },
      blocks: [{ type: 'heading', level: 1, pageIndex: 0, text: heading }, { type: 'paragraph', pageIndex: 0, text: paragraph }],
    },
  };
}

/** A real header, then a page tree cut off in the middle with no cross-reference table or trailer. */
export function buildCorrupt() {
  return {
    bytes: Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Cou', 'latin1'),
    expected: { fixture: 'corrupt.pdf', error: 'InvalidPDFException' },
  };
}

const scan = (fixture, pageIndex = 0) => ({
  fixture, pages: 1, excluded: [], warnings: { [pageIndex]: ['ocr-required'] },
  blocks: [{ type: 'region', kind: 'page', pageIndex, bbox: [0, 0, 1, 1], contains: [] }],
});

/** Ground truth for the six earlier fixtures, taken from the drawing calls in generate.mjs. */
export const earlierExpectations = [
  {
    fixture: 'single-column.pdf', pages: 2, excluded: [], warnings: {},
    blocks: [
      { type: 'heading', level: 1, pageIndex: 0, text: 'A Walk Before Dawn' },
      { type: 'paragraph', pageIndex: 0, text: 'Rain softened the path to the old bridge. Mira stopped to watch the river.' },
      { type: 'paragraph', pageIndex: 1, text: 'Beyond the bridge, a lamp lit the station.' },
    ],
  },
  {
    fixture: 'academic.pdf', pages: 1, excluded: [], warnings: {},
    blocks: [
      { type: 'heading', level: 1, pageIndex: 0, text: 'A Study of Two Springs' },
      { type: 'heading', pageIndex: 0, text: 'Method and equipment' },
      { type: 'paragraph', pageIndex: 0, text: 'Measure each spring twice.' },
      { type: 'region', kind: 'table', pageIndex: 0, bbox: canonical([36, 226, 216, 326], 480, 600), contains: ['Spring', 'Length', 'A', '10 cm', 'B', '7 cm'] },
      { type: 'region', kind: 'equation', pageIndex: 0, bbox: canonical([36, 400, 84, 415], 480, 600), contains: ['F', '=', 'k', 'x'] },
      { type: 'heading', pageIndex: 0, text: 'Observations' },
      { type: 'paragraph', pageIndex: 0, text: 'Spring A stretched farther.' },
      { type: 'region', kind: 'figure', pageIndex: 0, bbox: canonical([282, 249, 335, 315], 480, 600), contains: [] },
      { type: 'caption', pageIndex: 0, text: 'Figure 1. Relative lengths.' },
    ],
  },
  scan('clean-scan.pdf'),
  scan('rotated-scan.pdf'),
  scan('noisy-scan.pdf'),
  {
    fixture: 'mixed-scan.pdf', pages: 4, excluded: [], warnings: { 1: ['ocr-required'], 2: ['ocr-required'] },
    blocks: [
      { type: 'paragraph', pageIndex: 0, text: 'The station is open.' },
      { type: 'region', kind: 'page', pageIndex: 1, bbox: [0, 0, 1, 1], contains: [] },
      { type: 'heading', pageIndex: 2, text: 'Field notes' },
      { type: 'region', kind: 'figure', pageIndex: 2, bbox: canonical([37, 146.7, 443, 250], 480, 600), contains: [] },
    ],
  },
];
