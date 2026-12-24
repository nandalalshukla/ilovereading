import type { SourceSpan } from './model.ts';

const ligatures: Record<string, string> = {
  '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi', '\uFB04': 'ffl', '\uFB05': 'st', '\uFB06': 'st',
};

/** Radical signs that some fonts report for whole characters. Unicode's NFKC covers only the other block. */
const radicals: Record<string, string> = {
  '\u2EA0': '民', '\u2EC4': '西', '\u2ED1': '長', '\u2ED8': '青', '\u2EDD': '食', '\u2EE4': '鬼', '\u2EE9': '黄',
  '\u2EEB': '斉', '\u2EED': '歯', '\u2EEF': '竜', '\u2EF2': '亀',
};

/** Letters that Persian, Urdu and their neighbours use and Arabic does not. */
export const hasPersianLetters = (text: string) => /[\u067E\u0686\u0698\u06A9\u06AF\u0679\u0688\u0691\u06BA\u06D2]/.test(text.normalize('NFKC'));

/** Arabic fonts often name their heh and yeh after the letters of Urdu and Persian that look the same. */
export const toArabicLetters = (text: string) => text
  .replace(/[\uFBA6-\uFBAD\u06BE\u06C1]/g, '\u0647').replace(/[\uFBFC-\uFBFF\u06CC]/g, '\u064A');

/** Same words, plain characters: ligatures expanded, invisible characters gone, one space between words. */
export function normalizeText(text: string) {
  return text
    .replace(/[\uFB00-\uFB06]/g, (character) => ligatures[character] ?? character)
    .replace(/[\u2E80-\u2EF3]/g, (character) => radicals[character] ?? character)
    // Arabic letters in their joined shapes and Chinese radical signs are the same letters.
    .replace(/[\u2F00-\u2FD5\uFB50-\uFDFB\uFE70-\uFEFC]+/g, (characters) => characters.normalize('NFKC'))
    // Word processors take their bullet from the Symbol font.
    .replace(/\uF0B7/g, '•')
    // A soft hyphen matters only where a line broke.
    .replace(/\u00AD(?=\s*\S)/g, '')
    .replace(/[\u200B\u2060\uFEFF]/g, '')
    // The font names no character for these glyphs. Leaving them out would hide the gap.
    .replace(/(?:(?![\t\n\v\f\r\u0085])\p{Cc})+/gu, '\uFFFD')
    .replace(/\s+/g, ' ')
    .normalize('NFC');
}

/** Characters the font could not name, shown as a replacement mark or a private symbol. */
export const hasUnknownCharacters = (text: string) => /\uFFFD|\p{Co}/u.test(text);

/**
 * Fonts whose signs carry the names of letters and fractions that stand at the same place in an
 * ordinary font, so that a plus reads as "þ" and an equals sign as "¼". No word is ever set in them.
 */
export function findMisnamedFonts(runs: Iterable<{ text: string; fontName?: string }>) {
  const fonts = new Map<string, { signs: number; odd: number; hasWords: boolean }>();
  for (const { text, fontName } of runs) {
    if (!fontName) continue;
    const font = fonts.get(fontName) ?? { signs: 0, odd: 0, hasWords: false };
    fonts.set(fontName, font);
    font.signs += text.replace(/\s/g, '').length;
    font.odd += text.match(/[þÞðÐ¼½¾]/g)?.length ?? 0;
    font.hasWords ||= /\p{L}{3}/u.test(text);
  }
  return new Set([...fonts].flatMap(([name, { signs, odd, hasWords }]) => !hasWords && odd >= 3 && odd >= signs * 0.5 ? [name] : []));
}

/** Letters of these scripts are drawn in another order or shape than they are written, and fonts often mix them up. */
export const hasFragileScript = (text: string) =>
  /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u.test(text);

const endsWithoutSpace = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303F\u30FC\uFF00-\uFF65]\p{M}*$/u;
const startsWithoutSpace = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303F\u30FC\uFF00-\uFF65]/u;

/** Scripts written without spaces between words, so a line break adds none. */
export const joinsWithoutSpace = (before: string, after: string) => endsWithoutSpace.test(before) && startsWithoutSpace.test(after);

/** Joins lines of text for comparison and headings. */
export const joinLines = (lines: readonly string[]) =>
  lines.reduce((text, line) => text + (text && !joinsWithoutSpace(text, line) ? ' ' : '') + line, '');

/** A bullet or a number that stands in front of a list item. */
export const listMarker = /^(?:[•◦▪▸‣●○■□–—*·-]|\(?(?:\d{1,3}|\p{L}|[ivx]{1,5})[.)]|\[\d{1,3}\]|\d{1,3}(?:\.\d{1,3}){1,4}\.?)$/iu;

/** The number or letter of a list item with its text. */
export const enumerator = /^(?:\(?(?:\d{1,3}|[a-z]|[ivx]{1,5})[.)]|\[\d{1,3}\])\s+\S/i;

const monospaced = /mono|courier|consol|menlo|monaco|typewriter|lettergothic|lucidacons|sourcecode|inconsolata|^cmtt|^cmsltt|ocr-?[ab]/i;

/** Every word on the line is set in a typewriter face, as in a code sample. */
export function isMonospaced({ segments }: { segments: readonly { pieces: readonly { run: { fontName?: string; monospaced?: true } }[] }[] }) {
  return segments.every(({ pieces }) => pieces.every(({ run }) => run.monospaced || monospaced.test((run.fontName ?? '').replace(/\s/g, ''))));
}

export function isRightToLeft(text: string) {
  const rtl = text.match(/[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE]/g)?.length ?? 0;
  const ltr = text.match(/[A-Za-z\u00C0-\u024F\u0370-\u052F]/g)?.length ?? 0;
  return rtl > ltr;
}

const mirrored: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«' };

/**
 * Brackets in text that runs from right to left. Many files name the shape that is drawn, which
 * is the opposite of the character. One that opens stands before a word, one that closes after it.
 */
export function mirrorBrackets(text: string, before: string, after: string) {
  return text.replace(/[()[\]{}«»]/g, (bracket, at: number) => {
    const isApart = (character: string) => character === '' || /[\s.,;:!?،؛؟]/.test(character);
    const [previous, next] = [text.charAt(at - 1) || (at === 0 ? before : ''), text.charAt(at + 1) || after];
    const looksOpen = isApart(previous) && !isApart(next);
    const looksClosed = !isApart(previous) && isApart(next);
    return /[([{«]/.test(bracket) ? (looksClosed ? mirrored[bracket]! : bracket) : (looksOpen ? mirrored[bracket]! : bracket);
  });
}

const hangul = /\p{Script=Hangul}/u;
/** Korean lines may break inside a word, and nothing on the page shows whether they do. */
export const mayBreakHangul = (before: string, after: string) => hangul.test(before.at(-1) ?? '') && hangul.test(after.charAt(0));

/** Whether both parts of a Korean line break are one word elsewhere in the document. */
export function joinsHangul(before: string, after: string, { words }: Vocabulary) {
  if (!mayBreakHangul(before, after)) return false;
  const [head, tail] = [/\p{L}+$/u.exec(before)?.[0] ?? '', /^\p{L}+/u.exec(after)?.[0] ?? ''];
  return words.has((head + tail).toLowerCase());
}

export const endsSentence = (text: string) => /[.!?:;…。！？؟]["'”’)\]]*$/.test(text);

const commonWords = new Set((
  'a about above across after again against air all alone along already also always among an and another any anybody anyone ' +
  'anything are around as ask at away back bad be became because become bed been before began behind being below ' +
  'beside best better between beyond big black blue body book both bottom bread bridge bright bring brother brought ' +
  'brown built but by call called came can cannot care carry case change child children city clear close cold colour ' +
  'come could country course cut dark day dead deep did different do does done door down draw drawn dry during each ' +
  'early earth east eat edge eight else empty end enough even evening ever every everybody everyone everything eye eyes face ' +
  'fact fall family far fast father feel feet fell felt few field find fine finished fire first five floor follow ' +
  'foot for form found four free friend from front full gave general get girl give given glass go going gold gone ' +
  'good got great green grew grey ground group grow had half hand hands hard has have he head hear heard heart heavy ' +
  'held help her here herself high him himself his hold home hour hours house how hundred idea if in inside into iron ' +
  'is it its itself keep kept kind knew know known land large last late later laugh lay lead learn least leave led ' +
  'left less let letter life light like line little live lived long look looked lost lot love low made make man many ' +
  'mark may me mean measure men might mile mind minute money moon more morning most mother mountain mouth move much ' +
  'must my name near need neck never new next night nine no nobody north not nothing now number of off often oil old on once ' +
  'one only open or order other our out outside over own page paper part pass past people place plan plant play point ' +
  'power present put question quiet quite rain ran reach read ready real red rest right river road rock room round ' +
  'run said salt same sat saw say school sea second see seem seen self sent set seven several shape she ship shop ' +
  'short should show side silent silver since sister sit six sky sleep slow small snow so some somebody someone something ' +
  'sometimes somewhere son soon sound south space spring stand star start state station step still stone stood stop ' +
  'story street strong such summer sun sure table take taken talk tall tell ten than that the their them themselves ' +
  'then there these they thing things think third this those though thought thousand three through time to today ' +
  'together told tomorrow too took top toward towards town tree true try turn turned two under understand until up ' +
  'upon us use used very voice wait walk wall want war warm was watch water way we week well went were west what ' +
  'when where whether which while white who whole why wide wife will wind window winter with within without woman ' +
  'wood word words work world worn would write written year yellow yes yet you young your yourself'
).split(' '));

/** Every common English word of up to three letters. A shorter fragment that is missing here is a syllable. */
const shortWords = new Set((
  'a ad ah am an as at ax be by do go ha he hi ho i id if in is it me my no of oh ok on or ow ox pa so to up us we ' +
  'ace act add ado age ago aid ail aim air ale all and ant any ape apt arc are ark arm art ash ask ate awe axe aye bad ' +
  'bag ban bar bat bay bed bee beg bet bib bid big bin bit boa bob bog boo bow box boy bra bud bug bum bun bus but buy ' +
  'bye cab can cap car cat cod cog cop cot cow coy cry cub cud cue cup cur cut dab dad dam day dew did die dig dim ' +
  'din dip doe dog dot dry dub dud due dug dun duo dye ear eat ebb eel egg ego elf elk elm end eon era eve eye fad fan ' +
  'far fat fax fed fee few fib fig fin fir fit fix flu fly foe fog for fox fry fun fur gag gap gas gay gel gem get gig ' +
  'gin god got gum gun gut guy gym had ham has hat hay hem hen her hew hex hey hid him hip his hit hob hoe hog hop hot ' +
  'how hub hue hug hum hut ice icy ill imp ink inn ion ire irk its ivy jab jam jar jaw jay jet jig job jog jot joy jug ' +
  'keg key kid kin kit lab lad lag lap law lay led lee leg let lid lie lip lit log lot low mad man map mar mat maw may ' +
  'men met mix mob mop mow mud mug nag nap net new nib nil nip nit nod nor not now nun nut oak oar oat odd ode off oil ' +
  'old one opt orb ore our out owe owl own pad pal pan par pat paw pay pea peg pen pet pie pig pin pit ply pod pop pot ' +
  'pro pry pub pun pup put rag ram ran rap rat raw ray red rib rid rig rim rip rob rod roe rot row rub rug rum run rut ' +
  'rye sad sag sap sat saw say sea see set sew sex she shy sin sip sir sit six ski sky sly sob sod son sop sow soy spa ' +
  'spy sty sub sum sun tab tag tan tap tar tax tea ten the thy tie tin tip toe ton too top tot tow toy try tub tug two ' +
  'urn use van vat vet vex via vie vow wad wag war was wax way web wed wet who why wig win wit woe won woo wry yak yam ' +
  'yap yes yet yew you zip zoo'
).split(' '));

const suffixes = /^(?:able|ably|al|ally|ance|ary|ated|ation|bled|cial|cially|cious|dled|dling|ence|ency|ened|ently|ered|ering|est|ful|fully|gled|hood|ible|ical|ically|ing|ingly|ings|ions|ish|ity|ive|ively|ized|ly|ment|ments|mous|ness|nient|ning|ous|ously|pled|rying|sary|sion|sions|sive|sively|tant|tened|tered|tial|tially|tical|ting|tion|tional|tions|tive|tively|tled|tling|tual|ture|tured|tures|ward|wards)$/;

/** Prefixes that take a hyphen in ordinary use: ex-wife, pre-war, co-operate. */
const hyphenPrefixes = new Set('bi co ex mid non pre pro tri x'.split(' '));

/** First halves that normally keep their hyphen: self-aware, well-known, twenty-one. */
const compoundHeads = new Set((
  'all anti cross deep double east eight ever ex fifty five forty four full great half high ill left life light ' +
  'long low mid nine ninety non north old one open over quarter quasi right second self semi seven seventy short ' +
  'single six sixty so south ten third thirty three twenty two well west'
).split(' '));

export type Vocabulary = {
  words: Set<string>;
  compounds: Set<string>;
  /** The lists above say nothing about this document. */
  isForeign?: boolean;
};

/** Words that stand after a hyphen of their own: "Vor- und Nachteile", "peut-être", "vende-se". */
const keepsHyphen = new Set((
  'und oder bis sowie bzw et ou e o og och eller en of i y u ' +
  't il ils elle elles on je tu nous vous ce ci là la le les lui leur moi toi même mêmes être dire se lo los las me te lhe'
).split(' '));

export function buildVocabulary(lines: Iterable<string>): Vocabulary {
  const words = new Set<string>();
  const compounds = new Set<string>();
  let continuesWord = false;
  let total = 0;
  let english = 0;
  for (const line of lines) {
    total += line.match(/\p{L}+/gu)?.length ?? 0;
    english += line.match(/\b(?:the|of|and|to|is|that)\b/gi)?.length ?? 0;
    const tokens = line.toLowerCase().match(/\p{L}+(?:[-\u2010]\p{L}+)*[-\u2010\u00AD]?/gu) ?? [];
    const breaksWord = /\p{L}[-\u2010\u00AD]$/u.test(line);
    for (const [index, token] of tokens.entries()) {
      // Fragments either side of a line break are the question, not the evidence.
      if ((index === 0 && continuesWord) || (index === tokens.length - 1 && breaksWord)) continue;
      (/[-\u2010]/.test(token) ? compounds : words).add(token.replace(/\u2010/g, '-'));
    }
    continuesWord = breaksWord;
  }
  return { words, compounds, isForeign: total >= 100 && english < total * 0.03 };
}

/**
 * Whether a hyphen at a line end was only typesetting. Without good evidence the
 * hyphen stays, because a stray hyphen is readable and a destroyed compound is not.
 */
export function joinsWithoutHyphen(before: string, after: string, { words, compounds, isForeign = false }: Vocabulary) {
  if (before.endsWith('\u00AD')) return true;
  const head = /([\p{L}\u2010'’-]*)[-\u2010]$/u.exec(before)?.[1]?.toLowerCase();
  const tail = /^\p{Ll}+/u.exec(after)?.[0];
  if (!head || !tail || /[-\u2010]/.test(head) || /^\p{Ll}+[-\u2010]\p{L}/u.test(after)) return false;
  const known = (word: string) => words.has(word) || commonWords.has(word);
  if (compounds.has(`${head}-${tail}`)) return false;
  if (known(head + tail)) return true;
  // Other languages break almost any word, and rarely at a hyphen that belongs to it.
  if (isForeign) return !keepsHyphen.has(tail);
  if (compoundHeads.has(head)) return /^(?:est|ing|ings|ly|ness)$/.test(tail);
  if (suffixes.test(tail)) return true;
  if (hyphenPrefixes.has(head) || (head === 're' && tail.startsWith('e'))) return false;
  // Longer unknown fragments stay apart: rare words such as "brass-bound" look just the same.
  const isSyllable = (part: string) => part.length <= 3 && !shortWords.has(part) && !known(part);
  return (head.length > 1 && isSyllable(head)) || isSyllable(tail);
}

/** Something that recognition could have read from letters, and not from dots, dust or an ornament. */
export function isWordLike(token: string) {
  const letters = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (/^[\d.,:/-]+$/.test(letters) || /^[aio]$/i.test(letters) || /^\p{Lu}$/u.test(letters)) return true;
  if (/[^\p{Script=Latin}\p{M}'’-]/u.test(letters)) return /^[\p{L}\p{M}\p{N}'’.-]+$/u.test(letters);
  return /[aeiouyæœ]/i.test(letters.normalize('NFD')) && /[^aeiouyæœ\p{M}]/iu.test(letters.normalize('NFD'));
}

/** Whether a drop capital is a word of its own, as in "A narrow gate". */
export function isWholeWord(capital: string, next: string, { words }: Vocabulary) {
  if (!/^["“‘]?[AIO]$/.test(capital)) return false;
  const rest = /^\p{L}+/u.exec(next.trimStart())?.[0]?.toLowerCase() ?? '';
  const known = (word: string) => words.has(word) || commonWords.has(word);
  return known(rest) && !known(capital.toLowerCase() + rest);
}

export type TextBuilder = { text: string; sources: SourceSpan[] };

/** Adds text and keeps the spans gap-free: a joining space belongs to the span before it. */
export function appendText(
  builder: TextBuilder,
  text: string,
  separator: '' | ' ',
  source: Pick<SourceSpan, 'pageIndex' | 'bbox'>,
) {
  const last = builder.sources.at(-1);
  let addition = text;
  if (last && (separator || /^\s/.test(text))) {
    addition = text.trimStart();
    if (addition && !builder.text.endsWith(' ')) {
      builder.text += ' ';
      last.end += 1;
    }
  } else if (!last) {
    addition = text.trimStart();
  }
  if (!addition) return;
  const start = builder.text.length;
  builder.text += addition;
  builder.sources.push({ ...source, start, end: builder.text.length });
}

export function dropFromEnd(builder: TextBuilder, count: number) {
  builder.text = builder.text.slice(0, builder.text.length - count);
  while (builder.sources.length > 0) {
    const last = builder.sources.at(-1)!;
    last.end = Math.min(last.end, builder.text.length);
    if (last.end > last.start) break;
    builder.sources.pop();
  }
}
