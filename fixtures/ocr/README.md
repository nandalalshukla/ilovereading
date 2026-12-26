# OCR quality corpus

Original synthetic text, written in `generate.py` before any page was rendered, so `ground-truth.json` is exact. The font is Foxit Serif from the pinned `pdfjs-dist` package, whose license ships in that package as `LICENSE_FOXIT`. All PDFs are image-only.

| File | Page | Words |
| --- | --- | --- |
| `clean-book.pdf` | 5.5 × 8.5 in, 11 pt, 300 dpi black and white | 244 |
| `low-resolution.pdf` | Same page, 100 dpi grey JPEG | 244 |
| `noisy-faded.pdf` | Same page, 200 dpi grey JPEG, faded ink on uneven paper, grain and dust | 244 |
| `skewed.pdf` | Same page, 200 dpi, turned 1.5° clockwise | 244 |
| `two-column.pdf` | Letter page, two 10 pt columns, 300 dpi | 251 |
| `rotated-pages.pdf` | The book page four times with `/Rotate` 0, 90, 180 and 270 and an offset crop box. Every page displays upright. | 244 each |

```sh
python fixtures/ocr/generate.py   # rewrites the PDFs, needs Pillow (made with 13.0.0)
node fixtures/ocr/measure.ts      # error rates and time in Chromium, about five minutes
```

`measure.ts` prints Markdown tables and writes every word with its confidence to `.cache/ocr-quality.json`. It builds the test-only page in `apps/web/src/ocr/quality/`, which the app build does not include. Results are recorded in [ocr-quality.md](../../docs/agents/ocr-quality.md).
