The two ECMAScript modules bundle the named handler exports from Cindy commit
`59ac4ce6c58aea61e8a83afbf48248aeb2d1bc3b` (Apache-2.0).
Their upstream source is in `packages/responses-chat-bridge/src/handler.ts`,
`packages/responses-anthropic-bridge/src/handler.ts` and
`packages/model-compat/src` in https://github.com/makecindy/cindy.
They were bundled as ESM with esbuild 0.21.3 for Node, resolving
`@cindy/model-compat` to that checkout's `src/index.ts`. Absolute source paths
were removed from generated comments. The adjacent notices cover both bundles.

Studio also uses Cindy’s model discovery and selection functions (bundled in
`packages/runtime/src/videoStudio/cindyCatalog.mjs`). The provider presets and
per-model protocol overrides use the same revision’s resolved Codex catalog.

Studio change in responses-chat.mjs: stop consuming the HTTP body at the
Chat Completions [DONE] marker and finish the translator immediately. Preserve
this behavior when regenerating the bundle. See ../session.test.mjs.

retry.mjs bundles retry policy exports from the same Apache-2.0 Cindy revision.
The source files are maker-core/src/agents/{shared/{network-error,overload-error},
codex/{retry-escalation,terminal-rate-limit-retry,app-server/protocol (codexErrorInfoTag)}},
maker-shared/src/{errorRedaction,syntheticTrigger}, and
apps/desktop/src/{main/maker-ipc/interruptedTurnAutoResume,shared/visibleText}.
The package paths begin at packages/. Built with esbuild 0.21.3 (ESM, Node 20),
with local import aliases and only the used protocol helper retained.
Studio supplies the app-server event and cancellation adapter in ../turnRecovery.mjs.
