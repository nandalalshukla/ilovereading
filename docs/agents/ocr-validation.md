# OCR validation agent

## Assignment

Validate the first M1 English OCR slice in real Chromium against the Vite production build. Cover raster-only and mixed PDFs, automatic selection, forced OCR, network boundaries, and missing-model recovery. This contributes to P05–P07 and T02. Coordinate with the PDF fixtures agent for ground truth and the OCR engine and integration agents for asset and UI contracts.

Owned paths are `tests/ocr.spec.ts` and this handoff. The integration agent owns shared production builds, project-wide test execution, commits, and pushes.

## Checks

1. Local fixture `clean-scan.pdf` has an image but no text layer. The English worker reads both known lines without a manual trigger. A same-origin English traineddata request is observed. The first recognized word has a nonempty bounding box within the source canvas.
2. Local fixture `mixed-scan.pdf` visits four pages. A digital page keeps its text layer and fetches no OCR model before manual activation. Forced recognition reads the visible sentence. OCR starts automatically on the raster-only page. A hybrid page retains its digital heading and prompts for manual recognition. A blank page leaves OCR idle.
3. The English model download fails in an isolated browser context. The source canvas and retry action remain available. Unblocking the model and retrying gives the expected scan text.
4. A request gate holds the first model download until cancellation is confirmed. The source remains visible, and retry fetches the model and recognizes the page.

All four scenarios deny and record HTTP requests to external origins and requests with an upload method or body. Same-origin asset downloads remain available and service workers are disabled. These tests exercise local PDF processing without third-party services. A separate offline cold-start test is required for complete T02 and T12 coverage.

## Browser evidence

Chromium 156.0.8078.79 on Cloud Linux, Vite production preview on loopback. The first run initialized OCR on the hand-drawn raster and recognized `THE EIYEE IS CALM` and `THE BRIDGE IS CLERK`. The source ground truth for that fixture revision was `THE RIVER IS CALM` and `THE BRIDGE IS CLEAR`. The word substitutions failed the exact-text assertion. The mixed PDF check reached page 2 after confirming digital skip and successful forced recognition on page 1, then encountered the same raster recognition errors. The model-failure and cancellation cases each reached retry successfully, then failed the same exact-text assertion. The first run ended before its final geometry and network assertions.

After the fixture agent replaced the hand-drawn raster with a DejaVu Sans raster, the same reference phrases passed all four tests against a fresh production build. The targeted command took 15.7 seconds in total, including preview startup and browser test execution. This is recorded as test duration. OCR accuracy and latency benchmarks require a broader corpus and controlled timing.

```sh
pnpm build
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium pnpm test:e2e tests/ocr.spec.ts
```

Typecheck and lint passed. See the engineering status for the full browser run.

## Resume point

This assignment is complete for the current M1 slice. A follow-up validation agent should begin by expanding the corpus to noisy and rotated scans and recording expected words, reading order, bounding-box provenance, character/word error rates and timings. Keep offline startup, same-page text overlap, and cancellation during active recognition as additional checks. The current cancellation test pauses the model fetch before worker initialization.

For a regression in the existing cases, rebuild before running the targeted command and coordinate exclusive use of preview port 4173. Compare the observed text to the fixture manifest before changing any expected words. Check the app's accessible labels if a locator fails. The model failure and cancellation tests match the hashed traineddata pathname using `eng.traineddata`.

## Follow-up checkpoint

The team lead continued this assignment when the agent runtime had no additional thread slot. The mixed PDF assertion now checks exact text from the cropped image, the independently displayed digital heading, and OCR coordinates offset into the 960 × 1200 source preview. The noisy fixture matches both lines exactly. The physically sideways fixture matches after using **Rotate source left**. This checks manual correction in the lab. Automatic orientation remains open.

`tests/offline-lab.spec.ts` covers cold Chromium profile restart and repair. The restart checks a network-only request fails, opens a distinct local PDF byte sequence through the picker, and recognizes both lines. The repair test removes the local model cache entry and reruns preparation online. See [the offline lab decision](../adr/0004-offline-lab-cache.md) for scope.

Next, add category-level error counts and evaluate physically rotated inputs without manual correction. Add cases with overlays and multiple images to refine the fallback. Reproduce with `pnpm build` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium pnpm test:e2e tests/ocr.spec.ts tests/offline-lab.spec.ts`.
