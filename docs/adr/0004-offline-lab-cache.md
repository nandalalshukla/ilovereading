# 0004. Cache the verified lab build for offline feasibility

**Status** Accepted for M1. How often to update and how to announce it remains in M7.

The lab provides an explicit setup action on a secure origin when built for production. The Vite build creates a versioned manifest for its HTML, emitted assets, and the synthetic PDF fixtures. The build also generates the licence texts of the bundled packages (`licenses/THIRD-PARTY.txt`) and includes them. A service worker downloads the entries one by one with same-origin requests and per-resource integrity metadata, and keeps every verified file, so a retry continues where the last one stopped.

The status rests on content, not presence. The worker hashes every cached file each time the app starts and again after setup, and only then does the page say "Ready to use offline." Otherwise it asks to repair the saved files. "Check and repair" is always offered when everything is ready. It hashes the files again, deletes a damaged one before it downloads it again, and says how many it replaced.

A full check at every start was chosen after measuring it. For 274 files with 22.5 MB, in Chromium on an Intel Core i7-8665U:

| CPU | Hashing every file |
| --- | --- |
| Full speed | 0.16 to 0.22 s |
| Slowed 4 times | 0.9 to 1.1 s |
| Slowed 6 times | 1.5 to 2.0 s |

Looking only for presence took 5 to 22 ms. The full check runs in the worker, so the page stays usable. A quick answer that is sometimes wrong was not worth one or two seconds on a slow device.

The worker also verifies each file before it serves it. A damaged or missing file is replaced from the network. Without a connection the request fails, so the dictionary or text recognition reports a problem instead of using wrong bytes.

**Updates.** Every build has its own service worker and its own cache, named after a hash of the manifest and the worker. When the browser finds a new worker, its `install` step fills the new cache completely. It copies files whose hash has not changed from the old cache and downloads the rest, then hashes everything once more. If anything is missing, installing fails and the old version stays in charge. The browser tries again when the app is next opened, and files that already arrived are kept.

A complete new version waits until no page uses the old one. There is no `skipWaiting`, because a page of the old version may still have to load its later parts, and those must come from the same build. Until then each version serves only its own files. The page says that a new version is saved and that closing all tabs starts it. The new worker deletes the old cache when it takes over. While both are kept they need up to twice the space.

The first download stays a decision of the reader. A worker whose predecessors never saved a file installs without downloading anything.

Taking files from the network on demand, as before, made the status wrong: the new worker took over with an empty cache and the next offline start failed.

The service worker handles only GET requests to known navigation paths and manifest assets. Local PDFs opened through the file picker and recognition results stay in browser memory. The manifest excludes user files and runtime responses. The traineddata artifact retains its compressed bytes under a binary filename. Vite preview treated the original `.gz` filename as HTTP transport encoding, causing the integrity check to reject the decompressed response.

Chromium production-preview tests cover restart with the same profile after setting the browser offline, import and OCR from the file picker, a missing model, one damaged file of unchanged size (the model and a dictionary shard, online and offline), and a dictionary lookup that meets a damaged shard. The update tests make two real builds and swap them on a test server: two tabs across an update, a connection that drops after two files, and a reader who never saved anything. Build files and precache scope are currently rooted at the origin. The times above were not measured on a phone. Chromium stops an install step after about five minutes. A slow connection then needs several visits, each of which continues where the last one stopped. Storage eviction, a full disk during an update, installation UX, and cross-browser coverage remain open before production use.
