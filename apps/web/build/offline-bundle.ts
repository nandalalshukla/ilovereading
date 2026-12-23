import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export function offlineBundle(): Plugin {
  return {
    name: 'offline-lab-bundle',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      if (!dir) throw new Error('The offline lab requires a build output directory.');
      const worker = await readFile(new URL('./offline-worker.js', import.meta.url), 'utf8');
      const fixtures = (await readdir(join(dir, 'fixtures')))
        .filter((filename) => filename.endsWith('.pdf'))
        .map((filename) => `fixtures/${filename}`);
      const paths = [...Object.keys(bundle).filter((name) => name.startsWith('assets/')), ...fixtures, 'index.html'];
      const assets = await Promise.all(paths.sort().map(async (path) => {
        const bytes = await readFile(join(dir, path));
        return {
          url: `/${path}`,
          integrity: `sha256-${createHash('sha256').update(bytes).digest('base64')}`,
        };
      }));
      const manifest = JSON.stringify(assets);
      const version = createHash('sha256').update(worker).update(manifest).digest('hex').slice(0, 24);
      await writeFile(join(dir, 'reader-lab-sw.js'), `self.__offlineLab = ${JSON.stringify({
        cacheName: `reader-lab-${version}`,
        assets,
      })};\n${worker}`);
    },
  };
}
