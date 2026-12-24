import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

/** Licence texts of the packages compiled into the scripts. Assets with their own folder carry their own. */
async function bundledNotices() {
  const app = createRequire(new URL('../package.json', import.meta.url));
  const reactDom = createRequire(app.resolve('react-dom'));
  const packages = [['react', app], ['react-dom', app], ['scheduler', reactDom], ['hash-wasm', app], ['pdfjs-dist', app]] as const;
  const notices = await Promise.all(packages.map(async ([name, require]) => {
    const entry = require.resolve(name).replaceAll('\\', '/');
    const folder = entry.slice(0, entry.lastIndexOf(`/node_modules/${name}/`) + `/node_modules/${name}/`.length);
    const { version } = JSON.parse(await readFile(`${folder}package.json`, 'utf8')) as { version: string };
    return `${name} ${version}\n\n${(await readFile(`${folder}LICENSE`, 'utf8')).trim()}\n`;
  }));
  return notices.join(`\n${'-'.repeat(72)}\n\n`);
}

export function offlineBundle(): Plugin {
  return {
    name: 'offline-lab-bundle',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      if (!dir) throw new Error('The offline lab requires a build output directory.');
      const worker = await readFile(new URL('./offline-worker.js', import.meta.url), 'utf8');
      await mkdir(join(dir, 'licenses'), { recursive: true });
      await writeFile(join(dir, 'licenses/THIRD-PARTY.txt'), await bundledNotices());
      const publicFiles = (await Promise.all(['fixtures', 'dictionary', 'licenses'].map(async (folder) => (
        (await readdir(join(dir, folder), { recursive: true, withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
      )))).flat();
      const paths = [...Object.keys(bundle).filter((name) => name.startsWith('assets/')), ...publicFiles, 'index.html'];
      const assets = await Promise.all(paths.sort().map(async (path) => {
        const bytes = await readFile(join(dir, path));
        return {
          url: `/${path}`,
          bytes: bytes.byteLength,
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
