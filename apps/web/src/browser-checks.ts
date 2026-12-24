import { runChecks } from './run-checks';

async function checkIndexedDB() {
  if (!globalThis.indexedDB) return false;
  const name = 'reader-diagnostics-' + crypto.randomUUID();
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore('probe');
  };
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const transaction = database.transaction('probe', 'readwrite');
      const store = transaction.objectStore('probe');
      store.put('probe', 1);
      const read = store.get(1);
      transaction.oncomplete = () => resolve(read.result === 'probe');
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
    const cleanup = indexedDB.deleteDatabase(name);
    await new Promise<void>((resolve, reject) => {
      cleanup.onsuccess = () => resolve();
      cleanup.onerror = () => reject(cleanup.error);
    });
  }
}

async function checkPrivateFiles() {
  if (!navigator.storage?.getDirectory) return false;
  const root = await navigator.storage.getDirectory();
  const name = 'reader-diagnostics-' + crypto.randomUUID();
  const handle = await root.getFileHandle(name, { create: true });
  try {
    const writer = await handle.createWritable();
    try {
      await writer.write('probe');
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => undefined);
      throw error;
    }
    return (await (await handle.getFile()).text()) === 'probe';
  } finally {
    await root.removeEntry(name);
  }
}

function checkWorker() {
  if (!globalThis.Worker) return false;
  const worker = new Worker(new URL('./capability-worker.ts', import.meta.url), { type: 'module' });
  let timeout: number | undefined;
  return new Promise<boolean>((resolve, reject) => {
    timeout = window.setTimeout(() => reject(new Error('Worker timed out')), 2500);
    worker.onmessage = (event) => resolve(event.data === 'ready');
    worker.onerror = (event) => reject(event.error ?? new Error('Worker failed'));
    worker.postMessage('ping');
    worker.addEventListener('messageerror', reject, { once: true });
    worker.addEventListener('error', (event) => event.preventDefault(), { once: true });
  }).finally(() => {
    window.clearTimeout(timeout);
    worker.terminate();
  });
}

export function checkBrowser() {
  return runChecks([
    ['Secure connection', () => window.isSecureContext],
    ['Drawing pages', () => Boolean(document.createElement('canvas').getContext('2d'))],
    ['Text recognition engine (WebAssembly)', () => typeof WebAssembly === 'object'],
    ['Offline use', () => 'serviceWorker' in navigator],
    ['Work in the background', checkWorker],
    ['Saving data (IndexedDB)', checkIndexedDB],
    ['Saving files (private file system)', checkPrivateFiles],
  ]);
}
