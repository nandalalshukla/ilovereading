# 0003. Run English OCR in a same-origin worker

**Status** Accepted for the M1 feasibility lab.

P05–P07 require offline English OCR and selective recognition while keeping original content accessible. This slice uses the pinned Tesseract.js 7 worker, LSTM core, and English model listed in the [engine handoff](../agents/ocr-engine.md). The production build emits all three assets locally. One disposable worker per recognition lets the caller terminate initialization and processing on cancel. The adapter uses the pinned worker message contract. Recheck that contract with the browser suite on dependency upgrades.

The lab auto-runs OCR when PDF.js reports an image operator and the inspected text layer contains zero letters or numbers. The heuristic is suitable for the four synthetic page types in this slice. An image operator can describe a photograph or decoration, and a few valid characters can coexist with a poor text layer. A document with text and an embedded image keeps its digital text and offers manual recognition of the whole rendered page. User-triggered OCR results appear separately with word positions in preview pixels. Region detection, duplicate suppression, calibrated confidence, and canonical PDF coordinates remain M1 experiments.

The existing source canvas limits recognition input to at most 1600 pixels on its longest side. Its dimensions depend on the PDF page. The lab aborts a request after 45 seconds. It keeps inputs and results in memory and does not persist OCR output. Production packaging and the browser origin checks establish same-origin execution. Cache verification and offline cold-start tests are tracked separately in T02/T12.
