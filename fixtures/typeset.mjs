import { Buffer } from 'node:buffer';

// Advance widths for the standard Times faces, in 1/1000 em, characters 32 to 122.
const widths = {
  regular: '250 333 408 500 500 833 778 333 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444',
  bold: '250 333 555 500 500 1000 833 333 333 333 500 570 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 570 570 570 500 930 722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667 333 278 333 581 500 333 500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444',
  italic: '250 333 420 500 500 833 778 333 333 333 500 675 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 675 675 675 500 920 611 611 667 722 611 611 722 722 333 444 667 556 833 667 722 611 722 611 500 556 722 611 833 611 556 556 389 278 389 422 500 333 500 500 444 500 444 278 500 500 278 278 444 278 722 500 500 500 500 389 389 278 500 444 667 444 444 389',
};
const table = Object.fromEntries(Object.entries(widths).map(([font, list]) => [font, list.split(' ').map(Number)]));
const special = {
  '“': [0x93, 444], '”': [0x94, 444], '‘': [0x91, 333], '’': [0x92, 333], '—': [0x97, 1000], '–': [0x96, 500],
  '•': [0x95, 350], '\u0001': [1, 556], '\u0002': [2, 556],
};

export const fontNames = { regular: 'F1', bold: 'F2', italic: 'F3' };
export const fontObjects = ['Times-Roman', 'Times-Bold', 'Times-Italic'].map((name) =>
  `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi /fl] >> >>`);

/** Sets "fi" and "fl" as single ligature glyphs, the way a typesetting program does. */
export const withLigatures = (text) => text.replaceAll('fi', '\u0001').replaceAll('fl', '\u0002');
export const plain = (text) => text.replaceAll('~', '');

export function measure(text, size, font = 'regular') {
  let total = 0;
  for (const character of text) {
    const width = special[character]?.[1] ?? table[font][character.codePointAt(0) - 32];
    if (width === undefined) throw new Error(`No width for ${JSON.stringify(character)}.`);
    total += width;
  }
  return total * size / 1000;
}

function encode(text) {
  let result = '';
  for (const character of text) {
    const code = special[character]?.[0] ?? character.codePointAt(0);
    result += code < 32 || code > 126 || '\\()'.includes(character) ? `\\${code.toString(8).padStart(3, '0')}` : character;
  }
  return result;
}

const fixed = (value) => String(Number(value.toFixed(3)));

export function showText(text, { x, y, size, font = 'regular', wordSpacing = 0, matrix = [1, 0, 0, 1] }) {
  return `BT /${fontNames[font]} ${size} Tf ${fixed(wordSpacing)} Tw ${matrix.join(' ')} ${fixed(x)} ${fixed(y)} Tm (${encode(text)}) Tj ET`;
}

/**
 * Greedy line breaking at spaces, real hyphens and "~" marks. Justified lines carry
 * the extra word spacing. Returns the lines and how each one ended.
 */
export function breakLines(source, { width, size, font = 'regular', indent = 0, justify = true }) {
  const lines = [];
  let line = '';
  const room = () => width - (lines.length === 0 ? indent : 0);
  const fits = (text) => measure(withLigatures(text), size, font) <= room();
  const finish = (ending) => {
    const text = withLigatures(line);
    const spaces = text.split(' ').length - 1;
    const slack = room() - measure(text, size, font);
    lines.push({
      text, ending,
      indent: lines.length === 0 ? indent : 0,
      wordSpacing: justify && ending !== 'end' && spaces > 0 ? Math.min(slack / spaces, size * 0.45) : 0,
    });
    line = '';
  };
  for (const word of source.split(' ')) {
    const pieces = word.split(/~|(?<=\p{L}-)(?=\p{L})/u);
    const lead = line ? ' ' : '';
    if (fits(line + lead + plain(word))) {
      line += lead + plain(word);
      continue;
    }
    let taken = 0;
    for (let count = pieces.length - 1; count > 0; count -= 1) {
      const head = pieces.slice(0, count).join('');
      const compound = head.endsWith('-');
      if (!fits(line + lead + head + (compound ? '' : '-'))) continue;
      line += lead + head + (compound ? '' : '-');
      finish(compound ? 'compound' : 'hyphen');
      taken = count;
      break;
    }
    if (taken === 0) finish('space');
    line = pieces.slice(taken).join('');
  }
  finish('end');
  return lines;
}

/** Number of the first object in `extra` of a document with this many pages. */
export const firstExtraObject = (pageCount) => 3 + fontObjects.length + pageCount * 2;

/**
 * Writes a complete PDF from pages of { content, media, crop, rotate }. A page may also have
 * `images` and `fonts` of its own (names to object numbers), `annotations` (object numbers) and a `filter` that its
 * content already went through. `extra` holds further objects of { head, stream }.
 */
export function buildPdf(pages, security, extra = []) {
  const pageStart = 3 + fontObjects.length;
  const shared = fontObjects.map((_, index) => [`F${index + 1}`, 3 + index]);
  const objects = [
    { head: '<< /Type /Catalog /Pages 2 0 R >>' },
    { head: `<< /Type /Pages /Kids [${pages.map((_, index) => `${pageStart + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>` },
    ...fontObjects.map((head) => ({ head })),
  ];
  for (const [index, { content, media, crop, rotate, images, fonts: own = {}, annotations, filter }] of pages.entries()) {
    const entries = (crop ? ` /CropBox [${crop.join(' ')}]` : '') + (rotate ? ` /Rotate ${rotate}` : '') +
      (annotations ? ` /Annots [${annotations.map((number) => `${number} 0 R`).join(' ')}]` : '');
    const fonts = [...shared, ...Object.entries(own)].map(([name, number]) => `/${name} ${number} 0 R`).join(' ');
    const pictures = images ? ` /XObject << ${Object.entries(images).map(([name, number]) => `/${name} ${number} 0 R`).join(' ')} >>` : '';
    objects.push(
      { head: `<< /Type /Page /Parent 2 0 R /MediaBox [${media.join(' ')}]${entries} /Resources << /Font << ${fonts} >>${pictures} >> /Contents ${pageStart + index * 2 + 1} 0 R >>` },
      { stream: Buffer.from(content, 'latin1'), entries: filter ? `/Filter /${filter} ` : '' },
    );
  }
  objects.push(...extra);
  if (security) objects.push({ head: security.dictionary });

  const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let length = parts[0].length;
  const add = (part) => { parts.push(part); length += part.length; };
  const offsets = [];
  for (const [index, { head, stream, entries = '' }] of objects.entries()) {
    offsets.push(length);
    const number = index + 1;
    if (stream) {
      const data = security ? security.encrypt(stream, number) : stream;
      add(Buffer.from(`${number} 0 obj\n<< ${entries}/Length ${data.length} >>\nstream\n`, 'latin1'));
      add(data);
      add(Buffer.from('\nendstream\nendobj\n', 'latin1'));
    } else {
      add(Buffer.from(`${number} 0 obj\n${head}\nendobj\n`, 'latin1'));
    }
  }
  const xref = length;
  const trailer = security ? ` /Encrypt ${objects.length} 0 R /ID [<${security.id}> <${security.id}>]` : '';
  add(Buffer.from(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f\r\n` +
    offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n\r\n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${trailer} >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}
