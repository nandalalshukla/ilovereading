type Code = { counts: Uint16Array; symbols: Uint16Array };

const lengthBases = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const lengthBits = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const distanceBases = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
  8193, 12289, 16385, 24577,
];
const codeLengthOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const damaged = Symbol('damaged');

function buildCode(lengths: readonly number[]): Code {
  const counts = new Uint16Array(16);
  for (const length of lengths) counts[length]! += 1;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let length = 1; length < 16; length += 1) offsets[length] = offsets[length - 1]! + counts[length - 1]!;
  const symbols = new Uint16Array(lengths.length);
  for (const [symbol, length] of lengths.entries()) if (length > 0) symbols[offsets[length]!++] = symbol;
  return { counts, symbols };
}

const fixedLiterals = buildCode(Array.from({ length: 288 }, (_, symbol) => symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8));
const fixedDistances = buildCode(Array.from({ length: 30 }, () => 5));

/**
 * Whether zlib data can be decoded to its end. PDF.js silently keeps what came before an
 * error, so half a page would look complete. Nothing is decoded here, only followed.
 * Missing checksums and trailing bytes are common in working files and are ignored, so
 * changed bytes that still decode to something go unnoticed.
 */
export function isCompleteFlate(data: Uint8Array): boolean {
  let at = 2;
  let bits = 0;
  let available = 0;
  let produced = 0;

  const take = (count: number) => {
    while (available < count) {
      if (at >= data.length) throw damaged;
      bits |= data[at]! << available;
      at += 1;
      available += 8;
    }
    const value = bits & ((1 << count) - 1);
    bits >>>= count;
    available -= count;
    return value;
  };
  const decode = ({ counts, symbols }: Code) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length += 1) {
      code |= take(1);
      const count = counts[length]!;
      if (code - count < first) return symbols[index + code - first]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw damaged;
  };
  const readCodes = (): [Code, Code] => {
    const literals = take(5) + 257;
    const distances = take(5) + 1;
    const orders = take(4) + 4;
    const orderLengths = Array.from({ length: 19 }, () => 0);
    for (const position of codeLengthOrder.slice(0, orders)) orderLengths[position] = take(3);
    const order = buildCode(orderLengths);
    const lengths: number[] = [];
    while (lengths.length < literals + distances) {
      const symbol = decode(order);
      if (symbol < 16) {
        lengths.push(symbol);
        continue;
      }
      if (symbol === 16 && lengths.length === 0) throw damaged;
      const value = symbol === 16 ? lengths.at(-1)! : 0;
      const repeat = symbol === 16 ? 3 + take(2) : symbol === 17 ? 3 + take(3) : 11 + take(7);
      for (let count = 0; count < repeat; count += 1) lengths.push(value);
    }
    return [buildCode(lengths.slice(0, literals)), buildCode(lengths.slice(literals, literals + distances))];
  };
  const followBlock = (literals: Code, distances: Code) => {
    for (;;) {
      const symbol = decode(literals);
      if (symbol === 256) return;
      if (symbol < 256) {
        produced += 1;
        continue;
      }
      const base = lengthBases[symbol - 257];
      if (base === undefined) throw damaged;
      produced += base + take(lengthBits[symbol - 257]!);
      const distance = decode(distances);
      const start = distanceBases[distance];
      if (start === undefined || start + take(distance < 4 ? 0 : (distance >> 1) - 1) > produced) throw damaged;
    }
  };

  if (data.length < 2 || (data[0]! & 15) !== 8 || ((data[0]! << 8) | data[1]!) % 31 !== 0) return false;
  try {
    for (;;) {
      // Some writers flush their data and never mark the last block.
      if (at >= data.length && produced > 0) return true;
      const last = take(1);
      const type = take(2);
      if (type === 3) return false;
      if (type === 0) {
        bits = available = 0;
        const length = take(8) | (take(8) << 8);
        const check = take(8) | (take(8) << 8);
        if ((length ^ check) !== 0xffff || at + length > data.length) return false;
        at += length;
        produced += length;
      } else if (type === 1) followBlock(fixedLiterals, fixedDistances);
      else followBlock(...readCodes());
      if (last) return true;
    }
  } catch (error) {
    if (error === damaged) return false;
    throw error;
  }
}
