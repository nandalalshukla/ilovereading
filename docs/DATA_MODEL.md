# Data model and persistence
Proposed logical schema; engineering implementation may refine field names while maintaining invariants and migration. UUIDs for user-owned entities; content IDs stable within revisions, source fingerprints SHA-256 or equivalent validated streaming digest. Timestamp UTC ISO or epoch consistently; date grouping uses stored timezone. Version all schemas.

## Records
| Record | Key fields and relationships |
|---|---|
| Book | id, sourceFingerprint, fileRef, sourceSize, pageCount, title, author, coverAssetRef?, addedAt, updatedAt, lastOpenedAt?, favorite, status enum, activeDocumentRevision?, importState, warningSummary |
| Collection | id, name, createdAt, updatedAt |
| BookCollection | collectionId + bookId unique, membership timestamps |
| Tag / BookTag | tag id/name/normalized unique name; tagId + bookId unique |
| FileAsset | id, logical path, kind, MIME, byteLength, sha256, owner/ref count, generation, state staged/committed/deleting |
| DocumentManifest | bookId, revisionId, formatVersion, sourceFingerprint, parserVersion, OCR versions/languages, ordered chapter/chunk refs, source page coverage, warnings, createdAt |
| Chapter | stableId, documentRevisionId, title?, level, ordered block IDs/references, source range, inferred flag |
| ContentBlock | id, type, payload, revisionId, source spans[], origin method, confidence?, language/direction?, correction state |
| SourceSpan | pageIndex zero-based, canonical normalized bbox or quads, optional raw text ranges, rotation/coordinate version |
| Annotation | id, bookId, kind highlight/note/bookmark, color?, note?, locator(s), quote/context?, revision/status linked/unmapped/review, createdAt, updatedAt |
| ReadingPosition | bookId, preferred mode, locator, approximate flag, updatedAt, percent/coverage reference |
| ReadingSession | id, bookId, start/end, activeMs, localDate/timezone, device/tab lease, checkpointAt |
| ReadingCoverage | bookId, revisionId, covered block/range or source-page intervals, completed chapters; merge overlapping coverage |
| Preferences | schemaVersion, global reader appearance, app theme, controls, motion, defaults, audio, accessibility, localization, backup interval, onboarding state |
| BookPreferences | bookId, override fields only |
| EnvironmentPreset | id, name, backgroundAsset?, audioAsset?, lighting, paper style?, volume, builtIn/version |
| PackManifest | id, kind OCR/dictionary, language, version, source/license, byte sizes, hashes, local files, state |
| ProcessingJob | id, bookId, task type, generation, phase, checkpoints, progress, lease, state, error code, updatedAt |
| BackupHistory | export ID, timestamp, format, status confirmed/initiated, optional size |
| Consent | enabled flag default false, policyVersion, changedAt; optional analytics aggregate/draft separate |
| FeedbackDraft | id, user-entered text, createdAt, optional reviewed diagnostics, submit state; no automatic content attachment |
Use DB indexes on fingerprint, lastOpened, title/author normalized, state, tag/collection associations, bookID for annotations and sessions. Search indexes derived and rebuildable; no network. Metadata edits must not modify source fingerprint. Deleting book cleans owned refs after transactions, retains shared assets only while referenced. No password or permanent remote credentials in DB.

## Block format (illustrative JSON)
```json
{
  "formatVersion": 1,
  "bookId": "example-book-id",
  "revisionId": "example-revision-id",
  "chapters": [{
    "id": "ch-1",
    "title": "Introduction",
    "blocks": [{
      "id": "block-001",
      "type": "paragraph",
      "payload": {"text": "Example extracted text."},
      "sources": [{"pageIndex": 0, "bbox": [0.12, 0.18, 0.85, 0.24]}],
      "origin": "digital",
      "confidence": null
    }, {
      "id": "block-002",
      "type": "preservedRegion",
      "payload": {"assetId": "example-figure-id", "kind": "equation"},
      "sources": [{"pageIndex": 0, "bbox": [0.12, 0.42, 0.85, 0.58]}],
      "origin": "rendered-source"
    }]
  }]
}
```
Block variants via discriminated union: heading (level,text), paragraph, list (items/order), image/figure (asset, optional caption), table (structured verified cells or region), equation/preservedRegion (asset/source, quality warning), caption, other source fallback. Large chapters/chunks stored separately; manifest references ordered hashes. Coordinates convention: canonical top-left normalized [xMin,yMin,xMax,yMax] of unrotated logical page; transform via PDF.js viewport and test rotation/crop scaling. Choose one exact convention and validate across all engines before commit. Character range offset convention explicitly UTF-16 code units matching JS/DOM or alternative consistent mapping; do not split surrogate pairs/graphemes in UI.

## Locator/annotation contract
```json
{
  "bookId": "example-book-id",
  "revisionId": "example-revision-id",
  "textRange": {"blockId": "block-001", "start": 0, "end": 7},
  "quote": {"exact": "Example", "prefix": "", "suffix": " extracted text."},
  "source": {"pageIndex": 0, "quads": [[0.12,0.18,0.24,0.18,0.24,0.20,0.12,0.20]]},
  "mapping": "verified"
}
```
Range end exclusive. Multi-block selections have ordered ranges (or related annotation group). Original PDF locator includes page, quads and quote where selectable, even when reflow unknown. Position locator can be source-only or content-only, with optional source hint. Never persist generated page numbers as canonical progress. Reanchor on content change: verify block+offset quote, then contextual match, then precise source mapping; multiple matches => unresolved and review. Store previous quote and original locator, never attach to wrong phrase. Quick navigation works in whichever mode has valid locator.

## Persistence and atomicity
IndexedDB for structured metadata and transactions; OPFS for large binary/structured chapter files, validated blob fallback. No atomic transaction spanning IndexedDB and OPFS: write staged blobs with hashes, verify, then commit DB references with journal state; publish manifest last. On start reconcile committed/staged/deleting records, detect missing/corrupt references, offer repair/source mode, garbage-collect orphan staging only after verifying no live job or reference. Locks/leases prevent concurrent import, delete, restore or migration conflicts. Never assume browser estimates are accurate; catch quota errors.
Migrations monotonic schema versions, transactional where possible, staged generations for file formats, restart safe, fixture tests old versions, reject unknown future backup versions without destructive writes. Retain previous generation until successful commit and validation; garbage collect via reference accounting. Persist export snapshot so concurrent annotations don't produce inconsistent manifests. Backup canonical metadata/content separate from derived indexes. Use streaming ZIP where feasible, manifest entries path/hash/size/record format and version, limits validated before extraction. Replace via staged logical generation; if insufficient space, abort rather than erase current data.
