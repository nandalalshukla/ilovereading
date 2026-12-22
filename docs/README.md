# Offline immersive PDF reader — engineering handover
**Specification version:** 1.0 (2026-12-23) | **Release:** Public beta | **Brand/domain:** TBD

This is the agreed implementation specification from five requirements rounds, building on the original “Immersive Digital Book Reading Platform” concept. It is not an implemented application, a generated repository, or a claim that any benchmark is already achieved.

## How to use this package
1. Extract these Markdown files. Copy AGENTS.md to the root of a new private repository; place the remaining specification files in docs/ (keep README.md as a specification README or merge it into the repository README).
2. Commit the documents as a requirements baseline. Supply CODING_AGENT_START_PROMPT.md to the coding agent, with access to the repository.
3. Execute IMPLEMENTATION_PLAN.md in order. Keep a living decision log, traceability table, test evidence, benchmark results and milestone status. No release gate can be waived silently.
4. Start with feasibility prototypes, not marketing or finished visuals. Require review before moving beyond each major gate.

| Document | Purpose |
|---|---|
| PRD.md | Product decisions, scope and requirements IDs |
| FEATURE_SPECIFICATIONS.md | User-visible behavior and edge cases |
| UI_UX_SPEC.md | Screen structure, controls, responsive and accessibility behavior |
| ARCHITECTURE.md | Boundaries, stack, local data flows and portability |
| PDF_PROCESSING_SPEC.md | Import, digital extraction, OCR, hybrid reconstruction and correction |
| DATA_MODEL.md | Domain entities, content format, anchors and storage consistency |
| OFFLINE_STRATEGY.md | Offline readiness, assets, storage, backup and updates |
| SECURITY.md | Threat model, privacy and security gates |
| TESTING.md | Fixtures, release criteria and measurable benchmarks |
| IMPLEMENTATION_PLAN.md | Milestones, dependencies, deliverables and gates |
| DEPLOYMENT.md | Cloudflare, private GitHub, validation and launch |
| AGENTS.md | Standing coding-agent rules |
| CODING_AGENT_START_PROMPT.md | Copy/paste starting task for an AI agent |

## Authority and outstanding decisions
Confirmed user choices in PRD.md are authoritative. Engineering proposals in other files specify recommended defaults; validate them via the spikes. If a proposed library, browser capability or assumption fails, report evidence and propose an alternative without weakening product requirements. Brand, domain, UI branding assets, exact OCR/dictionary datasets, feedback delivery destination, hosting variant, analytics collector, dependency versions, release support versions and performance reference-device details remain implementation-time choices or owner decisions as indicated. Do not register a domain, deploy publicly, send diagnostics, create paid resources, or publish repository code without authorization.

No AI features, cloud library, login or native distribution are part of this beta. Optional online feedback/analytics must not be needed for core functionality. Offline means after first successful install/setup and within available local storage; optional packs must be downloaded before use. User/browser deletion and storage eviction cannot be prevented absolutely. A 250 MB/1,000 page document is a benchmark target, not a universal device guarantee. Reconstruction is best-effort, with explicit fallback, not a promise of perfectly converting arbitrary PDFs.
