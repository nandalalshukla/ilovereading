import { createDictionary } from './lookup.ts';
import { manifestSha256 } from './pack-pin.ts';
import { createPackReader } from './pack-reader.ts';

export const { lookup, credits } = createDictionary(createPackReader({
  baseUrl: `${import.meta.env.BASE_URL}dictionary/en/`,
  manifestSha256,
}));
