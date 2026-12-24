// Writes deterministic large PDFs to .cache/large-pdf/ without holding one in memory.
// Usage: node scripts/large-pdf.mjs [pages|size|combined ...]   (default: all three)
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import process from 'node:process';
import { finished } from 'node:stream/promises';
import { fileURLToPath, URL } from 'node:url';

/** An `imageSide` of n adds one uncompressed n × n RGB image, 3n² bytes, to every page. */
export const presets = {
  pages: { pageCount: 1000, imageSide: 0 },
  size: { pageCount: 50, imageSide: 1290 },
  combined: { pageCount: 1000, imageSide: 288 },
};

const pagesPerNode = 50;
const linesPerPage = 36;
const words = 'river lamp bridge morning quiet window letter garden road winter station paper harbour voice stone evening'.split(' ');

/** Mulberry32. Seeded per page so any page can be checked on its own. */
function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return (value ^ (value >>> 14)) >>> 0;
  };
}

function pageText(number, pageCount) {
  const next = random(number);
  const lines = [`Page ${number} of ${pageCount}`];
  for (let line = 1; line < linesPerPage; line += 1) {
    lines.push(Array.from({ length: 9 }, () => words[next() % words.length]).join(' ') + '.');
  }
  return lines;
}

function pageContents(number, pageCount, hasImage) {
  const text = pageText(number, pageCount)
    .map((line, index) => `${index === 0 ? '' : '0 -14 Td '}(${line}) Tj`)
    .join('\n');
  const image = hasImage ? 'q 200 0 0 200 206 40 cm /Im Do Q\n' : '';
  return `${image}BT /F1 11 Tf 54 740 Td\n${text}\nET`;
}

function* imageRows(number, side) {
  const next = random(number ^ 0x5bd1e995);
  const row = Buffer.alloc(Math.ceil((side * 3) / 4) * 4);
  for (let y = 0; y < side; y += 1) {
    for (let offset = 0; offset < row.length; offset += 4) row.writeUInt32LE(next(), offset);
    yield Buffer.from(row.subarray(0, side * 3));
  }
}

export async function writeLargePdf(path, { pageCount, imageSide }) {
  const output = createWriteStream(path);
  const hash = createHash('sha256');
  let position = 0;
  const offsets = [];

  async function write(data) {
    const bytes = typeof data === 'string' ? Buffer.from(data, 'latin1') : data;
    position += bytes.length;
    hash.update(bytes);
    if (!output.write(bytes)) await once(output, 'drain');
  }
  async function object(id, body) {
    offsets[id] = position;
    await write(`${id} 0 obj\n${body}\nendobj\n`);
  }

  // Ids: 1 catalog, 2 page tree root, 3 font, then the tree nodes, then the pages.
  const nodeCount = Math.ceil(pageCount / pagesPerNode);
  const perPage = imageSide > 0 ? 3 : 2;
  const pageId = (index) => 4 + nodeCount + index * perPage;

  await write('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  await object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  await object(2, `<< /Type /Pages /Count ${pageCount} /Kids [${Array.from({ length: nodeCount }, (_, node) => `${4 + node} 0 R`).join(' ')}] >>`);
  await object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let node = 0; node < nodeCount; node += 1) {
    const first = node * pagesPerNode;
    const count = Math.min(pagesPerNode, pageCount - first);
    const kids = Array.from({ length: count }, (_, index) => `${pageId(first + index)} 0 R`).join(' ');
    await object(4 + node, `<< /Type /Pages /Parent 2 0 R /Count ${count} /Kids [${kids}] >>`);
  }
  for (let index = 0; index < pageCount; index += 1) {
    const id = pageId(index);
    const images = imageSide > 0 ? ` /XObject << /Im ${id + 2} 0 R >>` : '';
    await object(id, `<< /Type /Page /Parent ${4 + Math.floor(index / pagesPerNode)} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >>${images} >> /Contents ${id + 1} 0 R >>`);
    const contents = pageContents(index + 1, pageCount, imageSide > 0);
    await object(id + 1, `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`);
    if (imageSide > 0) {
      offsets[id + 2] = position;
      await write(`${id + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imageSide} /Height ${imageSide} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${imageSide * imageSide * 3} >>\nstream\n`);
      for (const row of imageRows(index + 1, imageSide)) await write(row);
      await write('\nendstream\nendobj\n');
    }
  }

  const xref = position;
  await write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let id = 1; id < offsets.length; id += 1) {
    await write(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  await write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  output.end();
  await finished(output);
  return { path, bytes: position, sha256: hash.digest('hex'), pageCount };
}

export const largePdfDirectory = fileURLToPath(new URL('../.cache/large-pdf/', import.meta.url));

export async function generate(name) {
  const preset = presets[name];
  if (!preset) throw new Error(`Unknown preset "${name}". Use ${Object.keys(presets).join(', ')}.`);
  await mkdir(largePdfDirectory, { recursive: true });
  return writeLargePdf(`${largePdfDirectory}${name}.pdf`, preset);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = process.argv.slice(2);
  for (const name of names.length > 0 ? names : Object.keys(presets)) console.log(await generate(name));
}
