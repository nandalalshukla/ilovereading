# 0004. Cache the verified lab build for offline feasibility

**Status** Accepted for M1. Production update and retention policy remains in M7.

The lab provides an explicit setup action on a secure origin when built for production. The Vite build creates a versioned manifest for its HTML, emitted assets, and the synthetic PDF fixtures. A service worker downloads the entries as one Cache Storage batch with same-origin requests and per-resource integrity metadata. The overview reports availability after the worker controls the page and confirms all manifest entries exist. Setup can refill a missing cache entry when the browser reconnects.

The service worker handles only GET requests to known navigation paths and manifest assets. Local PDFs opened through the file picker and recognition results stay in browser memory. The manifest excludes user files and runtime responses. The traineddata artifact retains its compressed bytes under a binary filename. Vite preview treated the original `.gz` filename as HTTP transport encoding, causing the integrity check to reject the decompressed response.

Chromium production-preview tests cover restart with the same profile after setting the browser offline, import and OCR from the file picker, and recovery of a missing model cache entry. Build files and precache scope are currently rooted at the origin. Cache integrity is checked during installation and repair. The readiness check on reopening confirms entry presence. Storage eviction, cache revalidation, version transitions across tabs, pruning older caches, installation UX, and cross-browser coverage remain open before production use.
