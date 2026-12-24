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
  | 'busy'
  | 'unavailable'
  | 'io';

const messages: Record<StorageErrorCode, string> = {
  empty: 'This file is empty.',
  'not-pdf': 'This file is not a PDF.',
  'source-unreadable': 'The original file could not be read. It may have been moved or changed. Choose it again.',
  quota: 'There is not enough browser storage for this file. Delete a stored file or free up disk space, then try again.',
  cancelled: 'Cancelled.',
  missing: 'The stored copy of this file is gone. Add the original PDF again to repair it.',
  damaged: 'The stored copy of this file is damaged. Add the original PDF again to repair it.',
  'copy-mismatch': 'The copy did not match the original, so it was not kept. Try again.',
  password: 'This PDF needs a password. Opening protected files is not supported yet.',
  'unreadable-pdf': 'This file is stored, but it could not be read as a PDF.',
  busy: 'Another tab is already working on this file.',
  unavailable: 'This browser does not allow file storage here. Private browsing can cause this.',
  io: 'The browser could not finish this storage operation. Try again.',
};

export class StorageError extends Error {
  override readonly name = 'StorageError';
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, options?: ErrorOptions) {
    super(messages[code], options);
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
