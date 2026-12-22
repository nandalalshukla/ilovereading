# Initial prompt for the coding agent
You are the senior engineer responsible for implementing my offline-first immersive PDF reading web application. I have completed five product/architecture/launch requirements rounds and supplied the detailed engineering handover. Read AGENTS.md and all specification Markdown files (typically docs/) before making changes. The requirements are approved; do not invent or drop features, switch to a server-first architecture, or build native applications yet.

## Goal
Build a production-ready public beta web application for novel readers and students. Users can import digital/scanned PDFs, view original or hybrid reflowable content, enjoy realistic customizable pages/environments, annotate and track progress, search and use offline dictionaries, back up and restore a personal library. After initial verified setup, all core functionality including import of a previously unseen PDF and English OCR works offline. No book data leaves the device. React/TypeScript/Vite/PWA/PDF.js, local OCR, pnpm modular workspace, local storage. Cloudflare static hosting later, private GitHub, optional explicitly consented privacy-preserving analytics and user-reviewed feedback. Future native portability only; no cloud sync/auth, genAI, payments, or native builds in beta.

## Start here
1. Inspect repository, requirements and environment. If repository empty, propose and then scaffold the minimal monorepo M0 (do not spend time designing marketing pages). If already initialized, preserve existing work. Record confirmed decisions vs proposed assumptions and identify blockers. Use neutral working product name, domain unset. Use official dependency docs and pin versions.
2. Execute M1 feasibility spike in IMPLEMENTATION_PLAN.md. Demonstrate on a small local browser harness:
   - Import local PDF and show original via PDF.js; text + placement extraction.
   - Reconstruct a clean single-column novel and try multi-column/academic fixture with preserved figures/table/equations. Show limitations, and fallback to original; no silent content loss.
   - Local Tesseract OCR using bundled worker/core/English model, automatically classify needed pages (forced OCR option), show OCR text and source geometry; test scanned and mixed pages. No CDN calls during offline run.
   - Demonstrate selectable reflow text, change font/viewport, preserve an anchored highlight or position; try realistic flip library and reduced-motion behavior.
   - Prototype actual local storage and background worker/checkpoint boundaries, check browser capabilities and offline reopening. Measure memory/time and general responsiveness, including large file/page-count target as feasible. Validate dictionary data and asset licensing candidates.
   - Supply legal/synthetic fixtures and manual reproduction, automated tests where feasible, actual logs/metrics, fixture quality report/limitations, recommended thresholds and architecture ADRs.
3. Do NOT implement the full UI, cloud backend or all milestones in the first pass. If OCR/semantic reconstruction/selection/large file spike fails, report precise evidence and options; ask before changing approved architecture/scope. Do not claim perfection or fabricate benchmark results.
4. At M1 completion, update docs/STATUS.md with actual implementation, Pxx/Txx traceability, commands/result evidence, unresolved cases and M2 plan. Stop for my review before major next milestone.

## Standards
No external book uploads, no hidden telemetry, preserve immutable original, explicit error/fallback, data durability and privilege minimization, strict TypeScript, safe workers, runtime validation, test offline, no placeholder UI, no hard-coded identity/domain, no licensing guesses. No unapproved purchases, public deployment or publication. Write reusable maintainable code and tests, minimal abstractions. Follow all release requirements and document tradeoffs.

Begin by summarizing your understanding and a short M0/M1 plan. Then perform only the appropriate first milestone(s), verify the work and present the results.
