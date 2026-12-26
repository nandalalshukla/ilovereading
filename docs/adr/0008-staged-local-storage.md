# 0008. Copy PDFs into staged browser storage and read them by range

**Status** Accepted for the M1 feasibility lab. Revisit the open points before M2 builds the library on it.

P21 requires originals up to 250 MB and 1,000 pages to be stored safely and opened early. A `FileStore` port holds immutable files under generated ids. The first adapter uses the origin private file system with synchronous access handles in a dedicated worker. The second stores 1 MiB chunks in IndexedDB and is used when a real probe of the first one fails. User file names are only a label in the journal.

An import streams 4 MiB pieces into a staged file while hashing the source, then reads the staged copy back and compares hashes. The journal moves from staged to verified, the file is published, and one IndexedDB transaction creates the book and ends the journal entry. No transaction can span both storage systems, so recovery runs when the Storage panel opens. It removes staged copies, finishes verified ones, deletes unreferenced files, and reports books whose file is missing or has the wrong size. A changed byte in a file of the right size is only found by the full check, which the user starts, or by adding the same PDF again.

A PDF that is already stored is not trusted by its fingerprint alone, because the file behind the record may have changed since. The import hashes the stored copy and replaces it when it differs. The new copy is published in the file store before that check, and the transaction that looks up the fingerprint also decides which file stays. A delete in another tab can therefore not leave a record without a file. Tests force a delete after each step of the check.

Replacing a damaged copy also deletes the text that was extracted from it, in the same transaction, because damage may have changed it. The panel says so and offers to extract again. An extraction that is still running on the old file stops at its next page instead of saving into the new record.

Counting pages runs after the import and outside its queue, with its own PDF.js worker. A file that only starts like a PDF can keep that worker busy for minutes, so stopping terminates it, and it stops by itself after 30 seconds. The reader and the inspector open files the same way, so a file that is cancelled or replaced takes its worker with it.

Extraction runs the same damage check as the reader on every page. PDF.js reports nothing about a page that it could only read in part, so without the check the panel would claim text for all pages. The check adds about 4 ms a page.

A Web Lock marks each live import and each text extraction, and the browser releases it when a tab dies. Duplicate detection does not depend on locks, because the fingerprint lookup and the book write share one transaction. Without Web Locks, recovery treats an import as abandoned after two minutes without a journal update, and a second extraction stops at its first checkpoint.

SHA-256 comes from `hash-wasm` 4.13.0 (MIT), because Web Crypto cannot hash a stream. It needs `wasm-unsafe-eval` in `script-src` and no broader exception. `@noble/hashes` 2.5.1 would avoid WebAssembly, but reached 41–47 MB/s against 60–62 MB/s in the same Chromium test.

PDF.js reads stored files through its range transport with background fetching turned off. It still allocates one buffer as large as the file and keeps every range it has read. In Chromium the untouched part of that buffer is reserved, not resident. Text extraction reopens the file after every 64 MiB read to release it. The viewer does not do this yet. The [storage handoff](../agents/storage.md) has the measurements.

Open before production use: a memory limit for long reading sessions, behaviour on phones and in Safari, a WebKit crash with the combined file, schema migrations, and what happens when the browser evicts data.
