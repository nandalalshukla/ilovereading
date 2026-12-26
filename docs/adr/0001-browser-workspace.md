# 0001. Start with one browser workspace package

**Status** Accepted for M0.

P20 specifies React, TypeScript, Vite and a modular pnpm workspace. `apps/web` contains the lab and browser adapters. Root scripts provide a shared quality gate. Extract engine and domain packages when a concrete platform boundary or reusable implementation emerges.

The browser lab probes IndexedDB and origin-private files with isolated write/read/delete operations. Service worker and WebAssembly checks only detect API presence. These checks inform M1 and do not establish durable storage, support policy, or offline readiness. The CI build uses Chromium for a fast signal. Add Firefox, WebKit and physical devices as the relevant workflows become testable.
