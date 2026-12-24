# 0006. Read pages at 200 dpi, clean poor scans and keep canonical OCR boxes

**Status** Accepted for the M1 feasibility lab. The numeric thresholds are proposals for owner approval.

P05–P07 need OCR that reconstruction can combine with digital text. OCR words become `TextRun` values on the unrotated crop box from the shared contract. The conversion inverts the PDF.js viewport transform used to draw the raster. That one matrix already holds the page rotation, manual turns, crop box offset and any cropped region, so no case needs its own formula.

Pages render at 200 dpi with a cap of 4 million pixels, which Letter and A4 fit. In the [measurements](../agents/ocr-quality.md), 200 dpi was as accurate as 300 dpi on clean pages and better on the noisy page, with less time and memory. Tesseract dropped text on grainy and shadowed pages while reporting about 95% confidence for the words it kept. The raster is therefore measured before reading. Grain is smoothed and uneven paper is flattened only when present.

A page gets `low-confidence-ocr` when its mean word confidence, weighted by characters, is below 80. This flagged all 28 measured pages with more than 5% character errors and none of the 31 with 2% or less. The same limit decides when OCR may overrule digital text. Digital text otherwise wins, and every dropped run is reported with a reason. Confidence cannot show text that was never detected, so the source page stays the reference.

This replaces the worker per recognition and the scalar-only core in [ADR 0003](0003-local-english-ocr.md). One worker serves consecutive pages and stops after 20 idle seconds. Cancelling the page being read terminates it. The build now ships the SIMD core, which read pages about three times faster with identical text, and keeps the scalar core for browsers without SIMD. This adds 3.9 MB to the offline download.

The thresholds come from two synthetic texts in one font. Recheck them against real scans, other typefaces and phones before beta.
