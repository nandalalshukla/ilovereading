const pattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const newId = () => crypto.randomUUID();

/** Ids become storage keys and OPFS entry names, so only generated UUIDs are accepted. */
export function assertLogicalId(id: string) {
  if (!pattern.test(id)) throw new TypeError('Storage ids must be generated UUIDs.');
}

export function isLogicalId(id: string) {
  return pattern.test(id);
}
