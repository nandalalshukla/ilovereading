# Offline PDF Reader

A browser-based reader for digital and scanned PDFs. The [product requirements](docs/PRD.md) cover original PDF viewing, hybrid reflow, annotation, and local storage, with offline operation after setup.

## Development

Use Node 24.22.3 and pnpm 11.25.0, as recorded in `.node-version` and `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open `/app` on the dev server to use the browser lab. Choose a synthetic sample or open a local PDF to inspect its source and text layer. Run the local quality checks with the following commands.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

To use an existing compatible Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its binary path. Browser tests start their own server from the production build. Vite's production output is `apps/web/dist`.

To try the app offline, run `pnpm build` and `pnpm preview`, open `/app` on the preview origin, and select **Save for offline use**. When it says “Ready to use offline.”, disconnect, reopen it in the same browser profile and open a local PDF. A later build is saved beside the current one and starts once all tabs of the app are closed. In the Inspect view, use **Rotate source left** for a sideways scan.

## Continue from here

1. Read [AGENTS.md](AGENTS.md) and the [specification index](docs/README.md).
2. Read the [current milestone and test evidence](docs/STATUS.md) and the [roadmap](docs/IMPLEMENTATION_PLAN.md).
3. For parallel work, check [the agent assignments and resume points](docs/agents/README.md) before taking ownership of files.
4. Extend the current milestone in a focused commit. Update status with requirement and test IDs, the commands and browsers used, any unresolved results, and the next task. Record durable technical decisions in `docs/adr/`.
