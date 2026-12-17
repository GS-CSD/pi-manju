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

Pi itself is an optional local installation, not a workspace dependency. CI runs the full application suite; existing failures must be reported or fixed, not hidden by narrowing the gate.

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
