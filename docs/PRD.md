# Product requirements document
## Vision and value proposition
Make reading a PDF feel like reading a physical book in an environment of the user's choosing, preserving access to the source document while enabling typography, layout, annotation and personal organization. Target general/novel readers and students equally. These audiences are both first-class; academic equations, figures and tables cannot simply disappear. First validate the web product with the owner and friends, then a public beta, then consider native packages only when repeat use and positive feedback support investment.

## Confirmed decisions (five rounds)
| ID | Requirement |
|---|---|
| P01 | PDF only, including text-based and scanned documents. No EPUB/DOCX/TXT import beta. |
| P02 | Both reflowable hybrid reading and original PDF view; switch anytime with approximate position mapping. |
| P03 | No registration or account requirement; optional accounts and cloud synchronization deferred. Books and user data stay locally by default; no book-content uploads. |
| P04 | Responsive desktop, tablet and mobile web; official modern Chrome, Edge, Firefox and Safari including mobile equivalents. Safe degraded behavior and warnings otherwise. |
| P05 | Offline core functionality after guided setup, including new PDF import and OCR; English OCR and dictionary, four environments included. Other language packs optional, self-hosted, versioned, integrity-checked and usable offline once installed. |
| P06 | Offline OCR automatically inspects each page, OCR only pages needing it, forced OCR option; this supersedes earlier “OCR every PDF” wording. |
| P07 | Hybrid reconstruction with structured text; preserve complex regions visually where necessary. Never misrepresent uncertain extraction or discard critical content silently. |
| P08 | Simple extracted-text correction editor; original PDF immutable. |
| P09 | Page flipping and continuous vertical scrolling, single/double-page layouts; realistic animation with simplified or disabled alternatives. |
| P10 | Persistent highlights/notes/bookmarks in both modes; link across modes where mapping reliable. |
| P11 | Local library: batch import, editable title/author/cover, collections, tags, favorites, search, filters, sorting, reading status, confirm deletion, resume. |
| P12 | Customize font family/size/color, spacing, margins, paper texture and color, width, layout, animation speed, optional flip sound, light/dark/sepia. Global defaults plus book overrides; app theme independent. |
| P13 | Four environments (rainy evening, traditional library, forest retreat, midnight focus), custom background and audio imports, ambient lighting, adjustable volume, saved presets, fullscreen/focus. |
| P14 | Search within book and across library content; English-to-English dictionary default, downloadable additional languages. |
| P15 | Reading progress, completed chapters, reading history, session duration, total reading time, daily history and bookmarks. |
| P16 | Portable versioned ZIP backup/restore with merge/replace, preview, duplicate detection, annotation export; configurable reminders, last-backup date. |
| P17 | Modern minimalist library with cover grid/list; realistic immersive reader; public landing page with Open Reader CTA. |
| P18 | Configurable persistent/auto-hide controls; side panels desktop, bottom sheets mobile; select text -> Highlight/Add Note/Copy (dictionary lookup also available). |
| P19 | Skippable but detailed animated interactive onboarding, accessible/replayable; explain features, offline storage, import and setup. |
| P20 | React, TypeScript, Vite, PWA, PDF.js local processing; modular pnpm monorepo. Use the architecture recommendations, benchmark uncertain components. |
| P21 | Original PDF opens as soon as safely stored/validated; progressive reflow content; cancel/retry/resume. Test up to 250 MB and 1,000 pages. |
| P22 | Device/browser storage protection, explicit privacy warning, no mandatory encryption; safe storage estimation, cleanup/export options and no unsafe imports. |
| P23 | Automatic update download when online, activate safely after user confirmation/restart, preserve/migrate data. |
| P24 | Cloudflare static hosting, private GitHub, automated quality gates, production-ready public beta. |
| P25 | Optional privacy-preserving analytics off until consent; in-app feedback, optional user-reviewed redacted diagnostics. |
| P26 | English UI initially, localization-ready architecture; no generative AI beta. Monetization deferred until validation. |
| P27 | Native Windows/macOS/Android/iOS later, only after web validation. No parallel native implementation. |
| P28 | Benchmark performance before release; no critical security or data-loss defects, offline and browser suite pass. |

## Personas and primary journeys
- A novel reader imports a novel, chooses sepia paper and a rainy environment, reads in a two-page spread, highlights a quote and resumes tomorrow offline.
- A student imports a scanned or two-column technical PDF, opens the original immediately, waits for local processing, switches to structured content, searches, reviews a preserved equation and adds a note. If extraction is wrong, correct text or inspect the original.
- A mobile reader installs resources, imports a fresh PDF in airplane mode, reads with single pages and low-motion controls, checks an offline definition, then backs up.
- A returning user updates the app, verifies library and highlights remain, and restores/merges a backup when migrating devices.

## Non-goals and constraints
No store of commercial books, DRM circumvention, online reading-content fetching, collaborative annotations, subscription/payment flow, AI/RAG, mandatory account, cloud synchronization, remote document processing, server-side private renders, or native deliverables now. No analytics that inspect reading content. No guarantee of perfect semantic parsing, absolute browser durability or universally identical platform performance. Native future builds may need platform-specific adapters and tests. Product name and domain undecided; use a neutral configurable working name.
## Release outcome
A user can reach a stable public URL, get offline-ready, import previously unseen digital/scanned PDFs offline, organize/read/search/annotate/restore them, choose immersive settings, and report issues without private content being transmitted. Release only after TESTING.md gates. Qualitative feedback and voluntary usage metrics guide the next investment.
