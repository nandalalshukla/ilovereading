# Architecture
## Principles
Local first, browser first, platform-agnostic core; no remote service in import/read/search/annotate/backup path. Explicit boundaries and incremental vertical slices. Data owned by user on device. Source PDF immutable; derived document versioned and recoverable. Critical storage operations idempotent and recoverable.

## Stack and validation
Confirmed: React, strict TypeScript, Vite, PWA, PDF.js, pnpm monorepo. Proposed complementary defaults: React Router, Tailwind, shadcn/ui, Zustand (ephemeral UI only), Workbox or Vite PWA integration, Tesseract.js WASM, Dexie (IndexedDB), OPFS with IndexedDB blob fallback if validated, MiniSearch or suitable incremental index, Zod schema validation, StPageFlip/React PageFlip subject to interactive selectable-DOM proof, Web Audio/HTMLAudio as appropriate, Vitest and Playwright. Pin compatible stable dependencies and lockfile; record license/source/version. Benchmark alternatives rather than force a library that breaks the product. No external AI/ML cloud API; OCR is local recognition.
Tauri 2 future target (React static output plus native bridge); SQLite/native file adapters later; do not introduce Rust/native scaffolding as beta dependency. PDF engine interface allows another browser-safe implementation if benchmarks require it, preserving the agreed PDF.js baseline unless owner approves change. Landing page static/prerendered (no SSR service). Use separate route boundary for /app and landing; no fixed branding/domain in logic.

## Module graph (logical packages; avoid empty packages)
```
apps/web: routes, React, PWA registration, platform wiring
packages/domain: types, IDs, invariants, schemas (no DOM)
packages/application: import, library, annotation, progress, backup use cases
packages/document-engine: normalize, layout, versioned structured content
packages/pdf-engine: local PDF bytes -> extraction/render/source mapping
packages/ocr-engine: page image -> text + regions; model pack abstraction
packages/reader-engine: layout/pagination/anchors; DOM measurement adapter
packages/annotation-engine: quote/offset mapping & correction reconciliation
packages/search-engine: local indexing/query and result locators
packages/dictionary-engine: pack parsing/query
packages/storage: repositories, migrations, journaling, file storage, backup
packages/platform: browser file, quota, workers, assets, clock, capability adapters
packages/ui: reusable components/theme tokens
docs, fixtures, tests, scripts
```
Domain depends on no platform and exposes serializable contracts. Application coordinates domain and ports (repository/file/worker/import/packs); engines implement contracts. Web adapter performs DOM measurement and React rendering outside pure logic; workers own compute; native storage/engine adapters replace browser implementations later. UI never manipulates raw IndexedDB/OPFS directly. Avoid cyclic dependencies. Use dependency injection only where required for testability/platform variation. Separate runtime and persisted state. Define feature modules first; split packages when real reuse/boundaries exist. Public exports and path aliases scoped, import boundary checks. Typed errors and discriminated result/job state unions.
## Execution flows
1. Import orchestrator streams local file, validates and fingerprints, creates journal/job, stores source in staged path, commits validated metadata; original mode available promptly. Queue page processing, OCR when needed, reconstruction, version manifest and indexing. Persist checkpoint by page/chapter, commit only visible coherent chunks; cancel via signal, resume after crash/reopen.
2. Reader loads bounded book chunks, selects mode, resolves stored anchor, lays out visible pages plus neighbors; changes invalidate layout cache only, not stored content. Scroll/flip navigation updates position and active session. Annotate via selection-to-anchor mapping; transact and signal persistence. Correction creates revision, reanchors or flags review, invalidates affected caches.
3. Backup service snapshots consistent references/manifest, streams archive; restore stages and validates, previews conflicts, then commits new logical generation. Reconcile or garbage collect old generations.
4. Pack manager verifies manifest/version/hash/size, downloads when online to staging, activates atomically, test availability offline. Service worker owns cached app shell and resources, never stores personal books as web response caches. Update lifecycle coordinated with jobs and data schema.
5. Optional online transport only: opt-in analytics and explicit feedback submission. No account, cloud content storage or remote processing. Transport isolated, no hard dependency, offline drafts/opt-in queued aggregates with discard/opt-out.
## Ports and error model
Define concrete typed contracts during M1: BookRepository, AnnotationRepository, ProgressRepository, JobRepository, FileStore (stream/stage/read/delete/list/stat), StorageQuota, PdfEngine (inspect/render/extract/cancel), OcrEngine (recognize/installed packs), DocumentNormalizer, PaginationEngine, IndexService, DictionaryService, BackupService, AssetManager, PlatformCapabilities, Clock and OnlineTransport. Include abort signals, async results, typed errors (quota, permission, invalid file, password required/incorrect, unsupported, canceled, timeout, corrupt, version, temporary I/O). No silent retries forever; bounded queues, backoff, user-visible recovery.
Worker messages versioned with job/request ID, task, payload, progress/result/error/cancel; transferable buffers where beneficial. Reuse workers, bound concurrency by measured memory and device capability, terminate on cancellation when needed. Avoid giant data copies and base64. Browser background execution not guaranteed after closing tab; save checkpoints. Coordinate cross-tab jobs and migration via lock/capability or transaction leases with expiry; do not rely on tab events as durable synchronization. Distinguish source per-page and derived generation identity.
## Decisions to record
ADRs: selected extract/PDF.js configuration; OCR thresholds, dataset licenses/size; block granularity and source mapping; pagination and flip solution; browser storage fallback/locking; dictionary pack, ZIP streaming format, restore conflict policy; CSP/hosting asset strategy; analytics/feedback transport and privacy; compatibility thresholds. Record measured tradeoffs and owner-approved deviations. No speculative database server, Redis, Docker, Python server, remote queues or native build in beta.
