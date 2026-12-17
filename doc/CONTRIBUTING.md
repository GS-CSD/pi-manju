# Contributing

## Before editing

- Use Node.js 22.13+ and pnpm 11.
- `.nvmrc` specifies the Node version used by CI; `.editorconfig` and `.gitattributes` define source formatting and line endings.
- Read `doc/CONTEXT-MAP.md`, then the context document for the module being changed.
- Keep domain rules and schemas in `packages/runtime`; keep browser, local persistence, credentials and host integrations in `apps/desktop`.
- Keep shared serialized types and events in `packages/shared`.
- Avoid importing renderer code into host/runtime modules or exposing credentials in renderer state, logs, fixtures or tool results.

## Verify changes

```sh
pnpm typecheck
pnpm test
pnpm build
git diff --check
```

For a focused change, run the affected test files while iterating, then the repository checks before opening a pull request.

The native scene tests use real Pi and Codex processes with a local fake model. No external model key is needed. If these tools are missing from your machine, run the following from the repository root before `pnpm test` on macOS or Linux. The test dependencies stay separate from the application and the Docker image.

```sh
npm ci --prefix config/native-tests --ignore-scripts --no-audit --no-fund
export JARVIS_PI_SDK_PATH="$PWD/config/native-tests/node_modules/@earendil-works/pi-coding-agent/dist/index.js"
export JARVIS_CODEX_EXECUTABLE="$PWD/config/native-tests/node_modules/.bin/codex"
```

For the render test, set `JARVIS_MOTION_CHROMIUM_EXECUTABLE` to a sandbox-capable Chrome or Chromium executable if the default path is unavailable. CI checks these tools before running the full suite.

`config/vitest.config.ts` runs host/runtime tests in Node and renderer interaction tests in jsdom. `pnpm test` selects that configuration; pass test paths after the command to run a focused subset. Keep browser globals out of host tests; Node transport behavior must use Node's own Fetch/AbortSignal implementations.

Production public resources are explicitly listed in `apps/desktop/scripts/build-renderer.mjs`. Add new distributable assets there; keep user media out of `public` publication lists.

## Pull requests

- Explain the user-visible behavior and affected module boundary.
- Include tests for workflow, persistence, provider routing, approvals or project-scope changes.
- State which checks ran and any local prerequisites needed to reproduce them.
- Never include `.env.local`, API keys, local project databases, generated media, preview state or personal session data.
- Do not claim model generation, browser export or external service verification unless that action was actually performed.

## Third-party reference checkouts

Keep optional upstream reference repositories outside this project directory, in their own Git repositories. Installation and builds use only the workspace packages declared in `pnpm-workspace.yaml`.
