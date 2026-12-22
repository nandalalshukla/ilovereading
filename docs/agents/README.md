# M1 agent handoff

The team resumed from commit `b30a2fc` on `phase/m0-m1-foundation`. The current slice covers P05, P06, P07 and partial T02 evidence for local English OCR. Read [AGENTS.md](../../AGENTS.md), [STATUS.md](../STATUS.md), and the assignment before editing.

| Agent | Assignment | Owned files |
| --- | --- | --- |
| `ocr_engine` | Pin and package local English OCR, implement the cancellable browser worker adapter | OCR engine, asset build wiring, dependency manifests and lockfile. [Handoff](ocr-engine.md) |
| `pdf_fixtures` | Generate PDFs with known scan, digital, and mixed content | Fixture generator, fixture manifest, sample PDFs. [Handoff](pdf-fixtures.md) |
| `ocr_validation` | Verify OCR selection, privacy, and recovery through the production UI in Chromium | OCR browser tests. [Handoff](ocr-validation.md) |
| Team lead | Integrate page classification and controls, verify, document, and push | PDF UI and classification, project status and ADR. [Handoff](ocr-integration.md) |

Work from the shared checkout and check `git status -sb` before editing. Coordinate changes to another assignment's files or shared contracts with its owner. The team lead runs the combined checks and owns commits and pushes on the phase branch.

When resuming in a later chat, use the assignment name and its handoff file to recreate the brief. If the original agent is still available, send it the current Git revision and resume point. If a new agent takes over, give it the same file ownership, dependencies, and validation commands. Update the handoff with the last verified result and the next concrete step before stopping.
