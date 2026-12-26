export const importLock = (id: string) => `reader-import-${id}`;
export const processingLock = (bookId: string) => `reader-process-${bookId}`;

const abandonedAfterMs = 2 * 60_000;
export const heartbeatMs = 10_000;

/** Null in browsers without Web Locks. Callers then rely on the journal's own guards. */
function lockManager(): LockManager | null {
  return 'locks' in navigator ? navigator.locks : null;
}

export const hasLocks = () => lockManager() !== null;

/** Held for as long as `run` takes. The browser releases it if the tab or worker dies. */
export async function holding<T>(name: string, run: () => Promise<T>): Promise<T> {
  const locks = lockManager();
  return locks ? locks.request(name, run) : run();
}

/** Runs only when nobody holds the lock. Returns false when somebody does. */
export async function ifFree(name: string, run: () => Promise<void>): Promise<boolean> {
  const locks = lockManager();
  if (!locks) {
    await run();
    return true;
  }
  return locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await run();
    return true;
  });
}

/** Without Web Locks, a journal entry counts as live while its owner keeps updating it. */
export function looksAbandoned(updatedAt: number, now: number) {
  return now - updatedAt > abandonedAfterMs;
}
