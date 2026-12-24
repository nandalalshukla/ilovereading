const hidden = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
const rightToLeft = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/**
 * A file name that is safe to show inside a sentence. Control and direction marks can
 * make "fdp.exe" read as "exe.pdf", so they are left out. The stored name keeps them.
 */
export function displayName(name: string) {
  const shown = name.replace(hidden, '').trim() || 'Unnamed file';
  // First-strong isolate, so the name cannot reorder the words around it.
  return rightToLeft.test(shown) ? `\u2068${shown}\u2069` : shown;
}
