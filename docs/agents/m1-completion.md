# M1 completion assignments

Five builders finish the [M1 spike checklist](../IMPLEMENTATION_PLAN.md) in one shared checkout on `build/reader-beta`. The shared contract is `apps/web/src/document/model.ts`. The lead owns the contract, the lab shell (`main.tsx`, `style.css`), dependency manifests, the lockfile, shared config, `docs/STATUS.md`, `docs/M1_FEASIBILITY_REPORT.md` and Git commits.

| Agent | Owned files | Outcome |
| --- | --- | --- |
| `reconstruction` | `apps/web/src/document/` except `model.ts`, `fixtures/`, `apps/web/public/fixtures/`, `tests/reconstruction.spec.ts` | PDF.js extraction to canonical coordinates, reading order, hybrid blocks, coverage ledger, fixtures with ground truth |
| `ocr-quality` | `apps/web/src/ocr/`, `apps/web/src/ocr-*.ts`, `english-ocr.ts`, `page-ocr.tsx`, `tests/ocr*.spec.ts`, `fixtures/ocr/` | Canonical word boxes, mixed-page deduplication, character and word error rates by category |
| `reflow` | `apps/web/src/reflow/`, `tests/reflow.spec.ts` | Selectable paginated text, anchors through typography changes, flip evaluation, reduced motion |
| `storage` | `apps/web/src/storage/`, `tests/storage.spec.ts`, `scripts/large-pdf.mjs` | Streaming staged import, journal and resume, bounded reads, large-file measurements |
| `dictionary` | `apps/web/src/dictionary/`, `tests/dictionary.spec.ts`, `scripts/dictionary-*.mjs`, `docs/ASSET_LICENSES.md` | Offline English lookup, pack integrity, license candidates |

Each builder records its interfaces, measurements, failed cases and resume point in `docs/agents/<agent>.md` and its durable decision in the ADR number the lead assigns.

Give each agent its own output folder, so builds do not overwrite each other. Vite allows one preview server per project, so browser suites still have to take turns, whatever port they use.

```sh
READER_OUT_DIR=dist-reflow pnpm build
READER_OUT_DIR=dist-reflow E2E_PORT=4175 pnpm test:e2e tests/reflow.spec.ts
```
