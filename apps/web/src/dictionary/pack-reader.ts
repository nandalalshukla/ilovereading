import { findRecord, isShardText, parseManifest } from './pack-format.ts';
import type { PackManifest, PackRecord, PackShard } from './pack-format.ts';

export type MissingReason = 'not-found' | 'unreachable';

export class PackMissingError extends Error {
  readonly reason: MissingReason;

  constructor(file: string, reason: MissingReason) {
    super(`Dictionary file ${file} is ${reason}.`);
    this.reason = reason;
  }
}

export class PackDamagedError extends Error {
  readonly file: string;

  constructor(file: string) {
    super(`Dictionary file ${file} failed its integrity check.`);
    this.file = file;
  }
}

export interface PackReaderOptions {
  /** Folder of the pack, with a trailing slash. */
  baseUrl: string;
  manifestSha256: string;
  fetchFile?: typeof fetch;
  /** Unpacked shards kept in memory. Each is about 130 KB of text. */
  maxShards?: number;
}

const requestTimeoutMs = 20_000;

async function sha256(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function gunzip(bytes: ArrayBuffer) {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

export function createPackReader({
  baseUrl, manifestSha256, fetchFile = (...args) => fetch(...args), maxShards = 16,
}: PackReaderOptions) {
  let manifest: Promise<PackManifest> | undefined;
  const shards = new Map<string, Promise<string>>();
  /** Files whose last copy was damaged. Any cache on the way may still hold that copy. */
  const damaged = new Set<string>();

  async function load(file: string, expected: string) {
    let response: Response;
    let bytes: ArrayBuffer;
    try {
      response = await fetchFile(`${baseUrl}${file}`, {
        // Shard names carry their hash. The manifest name is fixed, so revalidate it.
        cache: damaged.has(file) ? 'reload' : file === 'manifest.json' ? 'no-cache' : 'default',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      // A static host may answer an unknown path with the app's HTML page.
      if (!response.ok || response.headers.get('content-type')?.startsWith('text/html')) {
        throw new PackMissingError(file, 'not-found');
      }
      bytes = await response.arrayBuffer();
    } catch (error) {
      throw error instanceof PackMissingError ? error : new PackMissingError(file, 'unreachable');
    }
    if (await sha256(bytes) !== expected) {
      damaged.add(file);
      throw new PackDamagedError(file);
    }
    damaged.delete(file);
    return bytes;
  }

  async function loadManifest() {
    const text = new TextDecoder().decode(await load('manifest.json', manifestSha256));
    let parsed: PackManifest | null = null;
    try {
      parsed = parseManifest(JSON.parse(text));
    } catch {
      // Not JSON. Reported below, like JSON of the wrong shape.
    }
    if (!parsed) throw new PackDamagedError('manifest.json');
    return parsed;
  }

  async function loadShard({ path, sha256: hash, first }: PackShard) {
    const bytes = await load(path, hash);
    const text = await gunzip(bytes).catch(() => '');
    if (!isShardText(text, first)) throw new PackDamagedError(path);
    return text;
  }

  function readManifest() {
    if (!manifest) {
      const loading = loadManifest();
      manifest = loading;
      loading.catch(() => { manifest = undefined; });
    }
    return manifest;
  }

  function readShard(shard: PackShard) {
    const { path } = shard;
    let text = shards.get(path);
    if (text) {
      shards.delete(path);
    } else {
      const loading = loadShard(shard);
      text = loading;
      loading.catch(() => { if (shards.get(path) === loading) shards.delete(path); });
    }
    // Map keeps insertion order, so the first key is the least recently used.
    shards.set(path, text);
    for (const oldest of shards.keys()) {
      if (shards.size <= maxShards) break;
      shards.delete(oldest);
    }
    return text;
  }

  async function readRecord(key: string): Promise<PackRecord | null> {
    const { shards: index } = await readManifest();
    let low = 0;
    let high = index.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((index[middle]?.first ?? '') <= key) low = middle + 1;
      else high = middle;
    }
    const shard = index[low - 1];
    if (!shard) return null;
    const record = findRecord(await readShard(shard), key);
    if (record === null) throw new PackDamagedError(shard.path);
    return record ?? null;
  }

  return { baseUrl, readManifest, readRecord };
}

export type PackReader = ReturnType<typeof createPackReader>;
