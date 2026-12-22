# 0002. Use a self-hosted PDF.js worker in the feasibility lab

**Status** Accepted for the first M1 slice. Revisit limits and asset inventory after fixture measurements.

PDF.js 6.5.438 comes from [Mozilla PDF.js](https://github.com/mozilla/pdf.js), distributed on npm as `pdfjs-dist` under Apache-2.0. The Vite build emits its worker as a same-origin asset. The inspector opens byte arrays in memory from the file picker or bundled synthetic samples. It displays a canvas and a separate plain-text diagnostic. PDF actions have no viewer integration and PDF annotations are excluded from the canvas. XFA and WASM decoding are disabled for this narrow fixture set. Additional local CMaps, fonts, and decoder assets and their licenses need review before expanding document support.

The laboratory caps input at 32 MiB, source preview at 1600 pixels on its longest side, embedded image decode at 16 million pixels, and diagnostic text per page at 4,000 runs or 100,000 UTF-16 code units. These caps are provisional and do not guarantee bounded memory for arbitrary PDFs. The image cap can omit oversized embedded images, and disabled annotation and decoder paths can affect fidelity. The original file is never modified. Changing the document destroys its loading task and worker. Changing the page cancels its pending render and text stream. The UI exposes PDF text origins in user units as diagnostics. Canonical normalized source boxes and reading order are M1 follow-up work.

The browser lab validates the first digital cases before selecting local OCR packs or committing to reconstruction, storage, or renderer boundaries. P21's large-file target requires a separate byte-range/staged-copy experiment and device measurements.
