# Engineering status

## M0 foundation

The pnpm workspace, strict TypeScript, lint, Vitest, Vite build and Playwright production smoke are in place. The lab at `/app` checks a dedicated worker round trip and write/read with cleanup in IndexedDB and OPFS. Secure context, Canvas 2D, WebAssembly and the service worker API are also checked. See [ADR 0001](adr/0001-browser-workspace.md) and the [fixture manifest](../fixtures/README.md).

### Evidence

Cloud Linux, Node 24.22.3, pnpm 11.25.0, Chromium 156.0.8078.79.

| Command | Observed result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Frozen workspace install passed |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Passed |
| `pnpm test` | 1 passed |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium pnpm test:e2e` | 1 passed against built output on loopback, with keyboard activation and a 360 px viewport |

GitHub Actions repeats the quality checks. Remote runner results and other browser/device results are pending.

## Requirement traceability

This table tracks full acceptance separately from the evidence above. All release acceptance scenarios remain pending.

| PRD IDs | Acceptance scenarios | Milestones | Evidence so far |
| --- | --- | --- | --- |
| P01, P11, P21 | T01, T07 | M1, M2, M5 | Pending |
| P02, P06, P07 | T02, T03 | M1, M3, M4 | Pending |
| P05, P19, P23 | T02, T12, T15 | M1, M6, M7 | API presence only |
| P08, P10 | T04, T06 | M1, M5 | Pending |
| P09, P12, P18 | T05, T15 | M1, M4 | Pending |
| P13, P14 | T08, T09 | M1, M6 | Pending |
| P15 | T10 | M5 | Pending |
| P16, P22 | T11, T13 | M2, M7 | Local storage smoke only |
| P03, P25 | T14 | M1, M8 | Pending |
| P04 | T13 | M0, M1, M8 | Chromium smoke only |
| P17, P26 | T07, T15 | M5, M6 | Pending |
| P20, P24, P28 | T16 | M0, M1, M8 | Workspace and local quality checks |
| P27 | T17 | M1, M8 | Pending |

## Next work

Start M1 with synthetic PDFs, local PDF.js rendering and extraction, then compare digital and scanned page behavior. Follow the [M1 spike checklist](IMPLEMENTATION_PLAN.md) for OCR, reconstruction, anchors, flip/touch, storage checkpoint recovery, license candidates and performance evidence. Record benchmark conditions and failed cases. The owner reviews the M1 results before M2.
