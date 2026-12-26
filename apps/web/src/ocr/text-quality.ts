/** Letters and digits, the only characters used to judge whether text is usable. */
export function countReadable(text: string): number {
  return text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
}

/** Characters a broken font mapping leaves behind: replacement, private use, control and unassigned. */
function countBroken(text: string): number {
  return text.match(/\uFFFD|[\p{Co}\p{Cn}]|(?![\t\n\r])\p{Cc}|\(cid:\d+\)/gu)?.length ?? 0;
}

/** True when broken characters make up a fifth or more of the visible text. */
export function isGarbled(text: string): boolean {
  const visible = text.replace(/\(cid:\d+\)/g, '\uFFFD').match(/\S/gu)?.length ?? 0;
  return visible > 0 && countBroken(text) / visible >= 0.2;
}
