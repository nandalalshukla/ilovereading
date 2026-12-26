import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import type { Plugin } from 'vite';
import { pdfAssetFolder, pdfAssetVersion } from '../src/pdf-assets.ts';

const pdfPackage = createRequire(new URL('../package.json', import.meta.url)).resolve('pdfjs-dist/package.json').replace(/package\.json$/, '');

/**
 * Files that PDF.js fetches by name. Left out on purpose: the Liberation fonts, whose licence
 * the owner has not decided on, the script fallbacks for browsers without WebAssembly, and
 * the interpreter for scripts in PDFs, which the reader never runs.
 */
async function pdfAssetFiles() {
  const cmaps = (await readdir(join(pdfPackage, 'cmaps'))).filter((name) => name.endsWith('.bcmap')).map((name) => `cmaps/${name}`);
  const fonts = (await readdir(join(pdfPackage, 'standard_fonts'))).filter((name) => /^Foxit.*\.pfb$/.test(name))
    .map((name) => `standard_fonts/${name}`);
  return ['wasm/openjpeg.wasm', 'wasm/jbig2.wasm', 'wasm/qcms_bg.wasm', ...cmaps, ...fonts];
}

const pdfAssetLicences = [
  ['OpenJPEG, JPEG 2000 decoder', ['wasm/LICENSE_OPENJPEG', 'wasm/LICENSE_PDFJS_OPENJPEG']],
  ['PDFium, JBIG2 and fax decoder', ['wasm/LICENSE_JBIG2', 'wasm/LICENSE_PDFJS_JBIG2']],
  ['qcms, colour profiles', ['wasm/LICENSE_QCMS', 'wasm/LICENSE_PDFJS_QCMS']],
  ['Adobe character maps', ['cmaps/LICENSE']],
  ['Foxit fonts', ['standard_fonts/LICENSE_FOXIT']],
] as const;

/** Serves the PDF.js decoders, character maps and symbol fonts from this site, under a versioned path. */
export function pdfAssets(): Plugin {
  return {
    name: 'pdf-assets',
    async buildStart() {
      const { version } = JSON.parse(await readFile(join(pdfPackage, 'package.json'), 'utf8')) as { version: string };
      if (version !== pdfAssetVersion) throw new Error(`src/pdf-assets.ts names PDF.js ${pdfAssetVersion}, but ${version} is installed.`);
    },
    async configureServer(server) {
      const files = new Map((await pdfAssetFiles()).map((file) => [`/${pdfAssetFolder}/${basename(file)}`, file]));
      server.middlewares.use((request, response, next) => {
        const file = files.get(request.url ?? '');
        if (!file) return next();
        readFile(join(pdfPackage, file)).then((bytes) => response.end(bytes), next);
      });
    },
    async generateBundle() {
      for (const file of await pdfAssetFiles()) {
        this.emitFile({ type: 'asset', fileName: `${pdfAssetFolder}/${basename(file)}`, source: await readFile(join(pdfPackage, file)) });
      }
    },
  };
}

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
  const assetNotices = await Promise.all(pdfAssetLicences.map(async ([name, files]) => {
    const texts = await Promise.all(files.map(async (file) => (await readFile(join(pdfPackage, file), 'utf8')).trim()));
    return `${name}, from pdfjs-dist ${pdfAssetVersion}\n\n${texts.join('\n\n')}\n`;
  }));
  return [...notices, ...assetNotices].join(`\n${'-'.repeat(72)}\n\n`);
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
