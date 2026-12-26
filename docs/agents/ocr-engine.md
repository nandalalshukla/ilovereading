# English OCR engine handoff

**Assignment owner** `ocr_engine`. Integrator `/root`.

**Scope** M1 local English OCR worker and same-origin build assets for P05/P06/P20 and T02/T14. The integrator owns page classification and React. The fixture and QA agents own synthetic inputs, ground truth and production browser coverage.

**Owned paths** `apps/web/src/english-ocr.ts`, `apps/web/package.json`, `pnpm-lock.yaml`, the `allowBuilds` entry in `pnpm-workspace.yaml`, and `apps/web/public/licenses/ocr/`.

## Contract and decisions

- `recognizeEnglish(canvas, signal, onProgress?)` returns recognized text and word boxes in raster pixels measured from the canvas's upper-left corner. Confidence is Tesseract's 0–100 estimate. The worker performs automatic page segmentation without detection of orientation and script. The engine neither changes the original PDF nor merges results with the digital text layer.
- Every job uses a dedicated classic Tesseract.js 7.0.0 worker. The adapter owns the Worker immediately and terminates it in a `finally` block. The caller can cancel during model retrieval, worker initialization or recognition. The engine has a 60-second backstop and a 4-million-pixel raster limit. The lab has its own 45-second UI timeout so it can present a specific retry state.
- The small adapter follows the pinned worker message contract because the library's `createWorker` promise supplies a Worker handle only after initialization. In the installed source, review `tesseract.js/src/createWorker.js` and `tesseract.js/src/worker-script/index.js` for the request sequence and response envelopes. Verify the `load`, `loadLanguage`, `initialize` and `recognize` actions when upgrading. Worker response errors and browser worker failures reject the current job without publishing partial text.
- Vite emits three hashed assets via `?url&no-inline`. The worker is about 111 KB, the scalar LSTM JavaScript wrapper embeds about 3.9 MB of compiled WebAssembly, and the compressed English model is about 3 MB. The scalar core establishes a baseline without requiring SIMD. The public bundle includes license text and notices at `/licenses/ocr/NOTICE.txt`.
- The core URL comes from the build and `eng` is supplied as local bytes via same-origin fetch with redirects disabled. Tesseract's default CDN selection and IndexedDB model cache are bypassed. The pinned worker recognizes a single file by its `.js` URL suffix. Query-qualified Vite dev URLs therefore add a `.js` fragment, which the browser omits from the HTTP request. The model and PNG buffers transfer to the worker. Persistent asset caching, service workers, offline reopen, worker reuse, deskew, model variants and accuracy tuning remain in later increments.
- Pinned sources include Tesseract.js 7.0.0 and `tesseract.js-core` 7.0.0 (Apache-2.0). English uses the `4.0.0_best_int` file from `@tesseract.js-data/eng` 1.0.0 (MIT package metadata, Apache-2.0 upstream model). pnpm verifies the artifacts against the lockfile and retains the strict release-age policy. The `tesseract.js` postinstall only advertises its OpenCollective, so the package-specific `allowBuilds` setting keeps it disabled.

Source package and model references are maintained upstream. [Tesseract.js worker](https://github.com/naptha/tesseract.js/blob/v7.0.0/src/worker-script/index.js) · [NAPTHA data variants](https://github.com/naptha/tessdata/blob/gh-pages/README.md) · [Upstream Tessdata Best license](https://github.com/tesseract-ocr/tessdata_best/blob/master/LICENSE).

## Verification and resume point

`pnpm install --frozen-lockfile`, `pnpm typecheck` and `pnpm lint` passed in Cloud. pnpm verified all 193 entries against supply-chain policy. The integrated Vite build emitted the model, worker and embedded WebAssembly core as separate same-origin assets.

A separate Chromium browser probe on the Vite dev server held the same-origin core request during worker initialization, selected Cancel OCR, and observed the native worker's `terminate()` call before the request was released. The initial block-letter scan returned eight words and valid pixel boxes in the direct raster probe. The first line contained two letter substitutions, which also reproduced on the PDF.js canvas before the fixture typography was revised. The production suite below is the reproducible acceptance check for current fixtures.

For work on this assignment, start at `recognizeEnglish` in `apps/web/src/english-ocr.ts` and the OCR Playwright coverage in `tests/ocr.spec.ts`. Run `pnpm build` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium pnpm test:e2e tests/ocr.spec.ts`. When upgrading an OCR dependency, recheck worker initialization and cancellation, the asset request trace, license notices and clean/low-quality accuracy. See [engineering status](../STATUS.md) for combined phase results.

## Selective OCR region assignment

**Owned paths** `apps/web/src/ocr-region.ts` and `apps/web/src/ocr-region.test.ts`. The integrator owns the canvas crop, trigger policy, and word box translation back to the preview.

`findOcrRegion(operators, viewportTransform, canvasWidth, canvasHeight)` follows PDF.js `save`, `restore`, and `transform` from the rendered viewport. It projects the unit square of one external image XObject to preview coordinates and rounds the bounds outward. The affine transform handles rotation and crop origin offsets from the viewport. This assignment covers simple image-and-text pages. Clipping, transparency, groups, forms, masks, multiple images, extra drawing, excessive operator counts, and image bounds outside the preview all return `null` for explicit fallback. The detector does not determine whether an image contains text or detect digital text overlaid inside the image crop.

`pnpm test apps/web/src/ocr-region.test.ts` passed all 20 cases. `pnpm typecheck` and `pnpm lint` passed. The installed PDF.js 6.5.438 operator list for mixed fixture page 3 gives image transform `[406, 0, 0, 103.281, 37, 350]`, which maps to `{x: 74, y: 293, width: 812, height: 207}` in the 960 × 1200 preview. During PDF.js upgrades, verify that `paintImageXObject` still paints the unit square and that the production OCR browser suite validates rebased word boxes. For future region expansion, evaluate `page.render({ recordImages: true, ... })` and `page.imageCoordinates` against complex fixtures before broadening the trigger policy.
