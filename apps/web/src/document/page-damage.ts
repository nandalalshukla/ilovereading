import type { PDFDocumentProxy } from 'pdfjs-dist';
import { isCompleteFlate } from './flate-check.ts';
import type { SourcePage } from './model.ts';

/** Larger drawings would take noticeable time to follow. */
const maxCheckedStream = 2_000_000;
/** Copying a page also copies its pictures, which is slow when they are this large. */
const slowCopy = 4_000_000;
const maxDictionary = 200_000;

type Stream = { object: number; dictionary: string; data: Uint8Array };

const latin = new TextDecoder('latin1');

function indexOf(data: Uint8Array, text: string, from: number, until: number) {
  const first = text.charCodeAt(0);
  for (let at = data.indexOf(first, from); at >= 0 && at < until; at = data.indexOf(first, at + 1)) {
    let matched = 1;
    while (matched < text.length && data[at + matched] === text.charCodeAt(matched)) matched += 1;
    if (matched === text.length) return at;
  }
  return -1;
}

/** Reads the one-page file that PDF.js wrote. Null when it is not laid out as expected. */
function readCopy(copy: Uint8Array): { page: string; streams: Stream[] } | null {
  const streams: Stream[] = [];
  let page = '';
  let at = indexOf(copy, '1 0 obj\n', 0, 200);
  while (at >= 0) {
    const header = /^(\d+) \d+ obj\n/.exec(latin.decode(copy.subarray(at, at + 30)));
    if (!header) break;
    const start = at + header[0].length;
    const end = indexOf(copy, 'endobj\n', start, start + maxDictionary + maxCheckedStream);
    const body = indexOf(copy, ' stream\n', start, end < 0 ? start + maxDictionary : end);
    if (body < 0) {
      if (end < 0) return null;
      const text = latin.decode(copy.subarray(start, end));
      if (/\/Type \/Page(?![A-Za-z])/.test(text)) page = text;
      at = end + 'endobj\n'.length;
      continue;
    }
    const dictionary = latin.decode(copy.subarray(start, body));
    const length = Number(/\/Length (\d+)/.exec(dictionary)?.[1]);
    const from = body + ' stream\n'.length;
    if (!Number.isSafeInteger(length) || from + length > copy.length) return null;
    streams.push({ object: Number(header[1]), dictionary, data: copy.subarray(from, from + length) });
    const next = indexOf(copy, 'endobj\n', from + length, from + length + 40);
    if (next < 0) return null;
    at = next + 'endobj\n'.length;
  }
  return page ? { page, streams } : null;
}

const flateOnly = /\/Filter (?:\[\s*)?\/FlateDecode(?:\s*\])?(?![^\]]*\/\w+Decode)/;

/** Exported for tests. */
export function isDamagedCopy(copy: Uint8Array, blank: boolean) {
  const read = readCopy(copy);
  if (!read) return false;
  const contents = /\/Contents (\[[^\]]*\]|\d+ \d+ R)/.exec(read.page)?.[1];
  const wanted = new Set([...(contents ?? '').matchAll(/(\d+) \d+ R/g)].map(([, object]) => Number(object)));
  const drawn = read.streams.filter(({ object, dictionary }) => wanted.has(object) || /\/Subtype \/Form(?![A-Za-z])/.test(dictionary));
  // The page names a content stream, and the file does not have it.
  if (blank && wanted.size > 0 && !read.streams.some(({ dictionary }) => !/\/(?:Type|Subtype|Length\d) /.test(dictionary))) return true;
  const encrypted = read.streams.some(({ dictionary }) => dictionary.includes('/Encrypt '));
  return drawn.some(({ dictionary, data }) => {
    if (!dictionary.includes('/Filter')) return false;
    // PDF.js empties a stream it cannot start to decode and keeps the name of its filter.
    if (data.length === 0) return blank;
    // A copy of a password-protected file is encrypted again, so its data cannot be followed.
    if (encrypted) return false;
    if (!flateOnly.test(dictionary)) return blank;
    return data.length <= maxCheckedStream && !isCompleteFlate(data);
  });
}

/**
 * Finds pages whose drawing instructions are cut off or cannot be decoded. PDF.js reports
 * neither: it shows what it could read, which may be a blank page. A page that cannot be
 * checked is not reported.
 */
export class DamageCheck {
  readonly #pdf: PDFDocumentProxy;
  #slow = false;

  constructor(pdf: PDFDocumentProxy) {
    this.#pdf = pdf;
  }

  async isDamaged({ pageIndex, runs, graphics, warnings }: SourcePage): Promise<boolean> {
    const blank = runs.length === 0 && graphics.length === 0;
    if (this.#slow && !blank && !warnings.includes('text-unreadable')) return false;
    try {
      const copy = await this.#pdf.extractPages([{ document: null, includePages: [pageIndex] }]);
      if (copy.length > slowCopy) this.#slow = true;
      return isDamagedCopy(copy, blank);
    } catch {
      return false;
    }
  }
}
