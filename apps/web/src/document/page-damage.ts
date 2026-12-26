import type { PDFDocumentProxy } from 'pdfjs-dist';
import { maxImagePixels } from '../pdf-assets.ts';
import { isCompleteFlate } from './flate-check.ts';
import type { PageWarning, SourcePage } from './model.ts';

/** Following larger data in script takes noticeable time. The browser's own decoder is asked first. */
const maxFollowed = 4_000_000;
/** Larger compressed pictures are not checked. Unpacking them would take longer than reading the book. */
const maxCheckedPicture = 2_000_000;
const maxDictionary = 200_000;
/** Pages are copied in groups, so that a picture they share is copied once and not once per page. */
const maxGroup = 64;
const groupSize = 16_000_000;

type PdfObject = { body: string; data?: Uint8Array };
type Finding = {
  /** The page's drawing instructions or a picture end too early. */
  damaged: boolean;
  /** Reasons that count only when the page shows nothing. */
  damagedIfBlank: boolean;
  /** PDF.js leaves out the whole drawing when a picture in it is too large. */
  oversized: boolean;
  checked: boolean;
};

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

/** Reads the file that PDF.js wrote. Null when it is not laid out as expected. */
function readObjects(copy: Uint8Array): Map<number, PdfObject> | null {
  const objects = new Map<number, PdfObject>();
  let at = indexOf(copy, '1 0 obj\n', 0, 200);
  while (at >= 0) {
    const header = /^(\d+) \d+ obj\n/.exec(latin.decode(copy.subarray(at, at + 30)));
    if (!header) break;
    const start = at + header[0].length;
    const end = indexOf(copy, 'endobj\n', start, copy.length);
    const stream = indexOf(copy, ' stream\n', start, end < 0 ? start + maxDictionary : end);
    if (end < 0 && stream < 0) return null;
    if (stream < 0) {
      objects.set(Number(header[1]), { body: latin.decode(copy.subarray(start, Math.min(end, start + maxDictionary))) });
      at = end + 'endobj\n'.length;
      continue;
    }
    const body = latin.decode(copy.subarray(start, stream));
    const length = Number(/\/Length (\d+)/.exec(body)?.[1]);
    const from = stream + ' stream\n'.length;
    if (!Number.isSafeInteger(length) || from + length > copy.length) return null;
    objects.set(Number(header[1]), { body, data: copy.subarray(from, from + length) });
    const next = indexOf(copy, 'endobj\n', from + length, from + length + 40);
    if (next < 0) return null;
    at = next + 'endobj\n'.length;
  }
  return objects;
}

const refsIn = (text: string) => [...text.matchAll(/(\d+) \d+ R/g)].map(([, object]) => Number(object));
const isPage = ({ body }: PdfObject) => /\/Type \/Page(?![A-Za-z])/.test(body);
const isPageTree = ({ body }: PdfObject) => /\/Type \/Pages(?![A-Za-z])/.test(body);
const flateOnly = /\/Filter (?:\[\s*)?\/FlateDecode(?:\s*\])?(?![^\]]*\/\w+Decode)/;

/** The pages of the copy in their order. */
function findPages(objects: ReadonlyMap<number, PdfObject>): PdfObject[] {
  const root = [...objects.values()].find((object) => isPageTree(object) && !object.body.includes('/Parent '));
  if (!root) return [...objects.values()].filter(isPage);
  const pages: PdfObject[] = [];
  const seen = new Set<PdfObject>();
  const visit = (object: PdfObject) => {
    if (seen.has(object)) return;
    seen.add(object);
    if (isPage(object)) pages.push(object);
    else for (const ref of refsIn(/\/Kids \[([^\]]*)\]/.exec(object.body)?.[1] ?? '')) if (objects.has(ref)) visit(objects.get(ref)!);
  };
  visit(root);
  return pages;
}

/** The streams that hold the page's own drawing, or null for one that the file does not have. */
function findContents(page: PdfObject, objects: ReadonlyMap<number, PdfObject>): (PdfObject | null)[] {
  const named = refsIn(/\/Contents (\[[^\]]*\]|\d+ \d+ R)/.exec(page.body)?.[1] ?? '');
  return named.flatMap((ref) => {
    const object = objects.get(ref);
    if (object?.data || !object?.body.startsWith('[')) return [object?.data ? object : null];
    return refsIn(object.body).map((inner) => objects.get(inner)?.data ? objects.get(inner)! : null);
  });
}

/** Everything the page draws with, but not the other pages that its links lead to. */
function findStreams(page: PdfObject, objects: ReadonlyMap<number, PdfObject>): Set<PdfObject> {
  const streams = new Set<PdfObject>();
  const seen = new Set<PdfObject>([page]);
  const waiting = [page];
  for (let object = waiting.pop(); object; object = waiting.pop()) {
    if (object.data) streams.add(object);
    for (const ref of refsIn(object.body)) {
      const next = objects.get(ref);
      if (!next || seen.has(next) || isPage(next) || isPageTree(next)) continue;
      seen.add(next);
      waiting.push(next);
    }
  }
  return streams;
}

/** How many bytes the browser unpacks, and whether it found the end. */
async function unpack(data: Uint8Array): Promise<{ complete: boolean; size: number }> {
  let size = 0;
  try {
    const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { complete: true, size };
      size += value.length;
    }
  } catch {
    return { complete: false, size };
  }
}

/** Null when the data is too large to say. The browser also refuses data that PDF.js reads without trouble. */
async function isCompleteDrawing(data: Uint8Array): Promise<boolean | null> {
  if (data.length < 20_000) return isCompleteFlate(data);
  if ((await unpack(data)).complete) return true;
  return data.length <= maxFollowed ? isCompleteFlate(data) : null;
}

const numberIn = (body: string, name: string) => Number(new RegExp(`/${name} (\\d+)`).exec(body)?.[1] ?? 0);

async function isCompletePicture({ body, data }: Required<PdfObject>): Promise<boolean> {
  if (/\/Filter (?:\[\s*)?\/DCTDecode/.test(body)) {
    // A JPEG ends in FF D9, sometimes with a few bytes of rubbish behind it.
    const end = data.subarray(-4096);
    for (let at = end.indexOf(0xff); at >= 0; at = end.indexOf(0xff, at + 1)) if (end[at + 1] === 0xd9) return true;
    return false;
  }
  if (!flateOnly.test(body) || data.length > maxCheckedPicture) return true;
  const { complete, size } = await unpack(data);
  return complete || size >= Math.ceil(numberIn(body, 'Width') * Math.max(1, numberIn(body, 'BitsPerComponent')) / 8) * numberIn(body, 'Height');
}

/** Judges each page of a copy that PDF.js made. Null when the copy cannot be read. Exported for tests. */
export async function judgeCopy(copy: Uint8Array): Promise<Finding[] | null> {
  const objects = readObjects(copy);
  if (!objects) return null;
  // A copy of a password-protected file is encrypted again, so its data cannot be followed.
  const isEncrypted = [...objects.values()].some(({ body }) => body.includes('/Encrypt '));
  const known = new Map<PdfObject, Promise<boolean | null>>();
  const isComplete = (stream: PdfObject, check: () => Promise<boolean | null>) => {
    const result = known.get(stream) ?? check();
    known.set(stream, result);
    return result;
  };
  const findings: Finding[] = [];
  for (const page of findPages(objects)) {
    const contents = findContents(page, objects);
    const finding: Finding = { damaged: false, damagedIfBlank: contents.length > 0 && contents.every((stream) => stream === null), oversized: false, checked: !isEncrypted };
    const streams = findStreams(page, objects);
    const drawn = new Set(contents.filter((stream) => stream !== null));
    for (const stream of streams) if (/\/Subtype \/Form(?![A-Za-z])/.test(stream.body)) drawn.add(stream);
    for (const stream of drawn) {
      const data = stream.data!;
      if (!stream.body.includes('/Filter')) continue;
      // PDF.js empties a stream it cannot start to decode and keeps the name of its filter.
      if (data.length === 0) finding.damagedIfBlank = true;
      else if (isEncrypted) continue;
      else if (!flateOnly.test(stream.body)) finding.damagedIfBlank = true;
      else {
        const complete = await isComplete(stream, () => isCompleteDrawing(data));
        if (complete === false) finding.damaged = true;
        if (complete === null) finding.checked = false;
      }
    }
    for (const picture of streams) {
      if (!/\/Subtype \/Image(?![A-Za-z])/.test(picture.body)) continue;
      if (numberIn(picture.body, 'Width') * numberIn(picture.body, 'Height') > maxImagePixels) finding.oversized = true;
      const { body, data } = picture as Required<PdfObject>;
      if (!isEncrypted && !await isComplete(picture, () => isCompletePicture({ body, data }))) finding.damaged = true;
    }
    findings.push(finding);
  }
  return findings;
}

/**
 * Finds pages whose drawing instructions or pictures are cut off, cannot be decoded or are too
 * large. PDF.js reports none of it: it shows what it could read, which may be a blank page.
 */
export class DamageCheck {
  readonly #pdf: PDFDocumentProxy;
  readonly #findings = new Map<number, Finding | null>();
  /** Milliseconds left. Reading the text of a page takes about 20, so checking may not take much longer. */
  #left: number;
  #group = 8;

  constructor(pdf: PDFDocumentProxy, budget = 5_000 + pdf.numPages * 50) {
    this.#pdf = pdf;
    this.#left = budget;
  }

  async #check(first: number, count: number) {
    const pages = Array.from({ length: Math.min(count, this.#pdf.numPages - first) }, (_, index) => first + index);
    let findings: Finding[] | null = null;
    const start = performance.now();
    try {
      const copy = await this.#pdf.extractPages([{ document: null, includePages: pages }]);
      findings = await judgeCopy(copy);
      this.#group = Math.min(maxGroup, Math.max(1, Math.floor(pages.length * groupSize / copy.length)));
    } catch {
      // One page that cannot be copied fails its whole group.
    }
    this.#left -= performance.now() - start;
    if (findings?.length !== pages.length) {
      this.#group = 1;
      if (pages.length === 1) this.#findings.set(first, null);
      return;
    }
    for (const [index, page] of pages.entries()) this.#findings.set(page, findings[index]!);
  }

  async warningsFor({ pageIndex, runs, graphics }: SourcePage): Promise<PageWarning[]> {
    const blank = runs.length === 0 && graphics.length === 0;
    while (!this.#findings.has(pageIndex) && (this.#left > 0 || blank)) await this.#check(pageIndex, this.#left > 0 ? this.#group : 1);
    const finding = this.#findings.get(pageIndex);
    if (!finding) return ['damage-unchecked'];
    if (finding.oversized) return ['graphics-omitted', 'page-damaged'];
    if (finding.damaged || (blank && finding.damagedIfBlank)) return ['page-damaged'];
    return finding.checked ? [] : ['damage-unchecked'];
  }

  async isDamaged(page: SourcePage): Promise<boolean> {
    return (await this.warningsFor(page)).includes('page-damaged');
  }
}
