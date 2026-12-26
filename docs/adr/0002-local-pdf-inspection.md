# 0002. Use a self-hosted PDF.js worker in the feasibility lab

**Status** Accepted for M1. Extended on 25 December 2026 with decoders, character maps and larger pictures.

PDF.js 6.5.438 comes from [Mozilla PDF.js](https://github.com/mozilla/pdf.js), distributed on npm as `pdfjs-dist` under Apache-2.0. The Vite build emits its worker as a same-origin asset. The inspector opens byte arrays in memory from the file picker or bundled synthetic samples. It displays a canvas and a separate plain-text diagnostic. PDF actions have no viewer integration, and XFA stays disabled.

Every PDF, opened or stored, uses the settings from `pdfOptions()` in `pdf-source.ts`.

PDF.js fetches some files only when a page needs them. The build copies them from the package to `assets/pdfjs-<version>/` on our own site and adds them to the offline cache, with their licence texts in `licenses/THIRD-PARTY.txt`. They are the WebAssembly decoders for JPEG 2000, JBIG2, fax pictures and colour profiles, 168 character maps for East Asian text, and the Foxit fonts, which stand in for Symbol, Dingbats and others that a file names but does not contain. They work with `script-src 'self' 'wasm-unsafe-eval'`, which `tests/reconstruction.spec.ts` checks. The Liberation fonts are left out because of their licence (see [asset licences](../ASSET_LICENSES.md)), so a file that names Helvetica without containing it is drawn in a system font. The script fallbacks for browsers without WebAssembly and the interpreter for scripts in PDFs are left out too.

`fontExtraProperties` is on. Without it PDF.js 6 does not publish the names of fonts, and bold headings, formulas and code in embedded fonts go unnoticed.

The laboratory caps input at 32 MiB, source preview at 1600 pixels on its longest side, embedded pictures at 45 million pixels, and diagnostic text per page at 4,000 runs or 100,000 UTF-16 code units. A4 at 600 dpi has 35 million pixels and Legal 43 million. PDF.js reduces a decoded picture above 16 million pixels before it is kept. A larger picture is left out, and its page gets `graphics-omitted`.

Reading one 4960 × 7016 page with OCR, the renderer process in Chromium peaked at 395 MB as a colour JPEG, 510 MB as JPEG 2000, 750 MB as a fax picture and 1.13 GB as uncompressed colour, against 225 MB with the reader open and no book. Phones were not measured. These caps do not guarantee bounded memory for arbitrary PDFs.

The original file is never modified. Changing the document destroys its loading task and worker. Changing the page cancels its pending render and text stream. The UI exposes PDF text origins in user units as diagnostics. Canonical normalized source boxes and reading order are M1 follow-up work.

The browser lab validates the first digital cases before selecting local OCR packs or committing to reconstruction, storage, or renderer boundaries. P21's large-file target requires a separate byte-range/staged-copy experiment and device measurements.
