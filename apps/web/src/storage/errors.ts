export type StorageErrorCode =
  | 'empty'
  | 'not-pdf'
  | 'source-unreadable'
  | 'quota'
  | 'cancelled'
  | 'missing'
  | 'damaged'
  | 'copy-mismatch'
  | 'password'
  | 'unreadable-pdf'
  | 'slow'
  | 'busy'
  | 'replaced'
  | 'unavailable'
  | 'io';

type Explanation = string | ((name: string) => string);

const explanations: Record<StorageErrorCode, Explanation> = {
  empty: (name) => `${name} is empty.`,
  'not-pdf': (name) => `${name} is not a PDF.`,
  'source-unreadable': (name) => `${name} could not be read. It may have been moved or changed. Choose it again.`,
  quota: (name) => `${name} does not fit. There is not enough browser storage. Delete a stored file or free up disk space, then try again.`,
  cancelled: 'Cancelled.',
  missing: (name) => `The stored copy of ${name} is gone. Add the original PDF again to repair it, or delete it.`,
  damaged: (name) => `The stored copy of ${name} is damaged. Add the original PDF again to repair it, or delete it.`,
  'copy-mismatch': (name) => `The copy of ${name} did not match the original, so it was not kept. Try again.`,
  password: 'Needs a password. This app cannot open it yet.',
  'unreadable-pdf': (name) => `${name} is damaged or not a real PDF. Add another copy, or delete it.`,
  slow: (name) => `Counting the pages of ${name} took too long, so it was stopped. The file is stored, but it may open slowly.`,
  busy: (name) => `Another tab is already working on ${name}.`,
  replaced: (name) => `The stored copy of ${name} was repaired, so this step stopped. Start it again.`,
  unavailable: 'This browser does not let the app store files here, so no PDF can be added. Private browsing can cause this.',
  io: 'The browser could not finish this step. Try again.',
};

/** `name` has to be safe to show, see displayName. */
export function explain(code: StorageErrorCode, name: string) {
  const explanation = explanations[code];
  return typeof explanation === 'string' ? explanation : explanation(name);
}

export class StorageError extends Error {
  override readonly name = 'StorageError';
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.code = code;
  }
}

const codesByName: Partial<Record<string, StorageErrorCode>> = {
  QuotaExceededError: 'quota',
  AbortError: 'cancelled',
  NotFoundError: 'missing',
  SecurityError: 'unavailable',
  PasswordException: 'password',
  InvalidPDFException: 'unreadable-pdf',
};

export function toStorageError(cause: unknown, fallback: StorageErrorCode = 'io'): StorageError {
  if (cause instanceof StorageError) return cause;
  // PDF.js errors and DOMExceptions do not share a base class, only a name.
  const name = typeof cause === 'object' && cause !== null && 'name' in cause ? String(cause.name) : '';
  return new StorageError(codesByName[name] ?? fallback, { cause });
}
