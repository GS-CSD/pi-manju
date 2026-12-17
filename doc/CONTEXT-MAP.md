# Context Map

Start with this map, then read only the module context relevant to a change.

| Area | Context | Owns |
| --- | --- | --- |
| Browser application and local host | [`doc/contexts/desktop.md`](contexts/desktop.md) | UI, preview gateway, local persistence, provider secrets, Pi host tools, approvals |
| Domain runtime | [`doc/contexts/runtime.md`](contexts/runtime.md) | Serialized project model, capabilities, graph validation, provider contracts, jobs, timeline, workflow rules |
| Shared contracts | [`doc/contexts/shared.md`](contexts/shared.md) | Cross-package event and type contracts |

The Node host dispatches canvas nodes in `apps/desktop/src/canvasNodeAgent.ts`. Studio conversations use the Pi/DSH host in `apps/desktop/src/agent/pi/`. Third-party reference checkouts belong outside this workspace.

## Dependency direction

```text
apps/desktop -> packages/runtime -> packages/shared
apps/desktop --------------------> packages/shared
```

Runtime code must not import desktop, renderer or Electron modules. The browser entry (`videoStudio/browser.ts`) stays separate from Node-only runtime adapters such as `projectStore.ts` and `jobs.ts`. Desktop adapters supply host services and credentials. Renderer code calls the validated desktop/preview bridge and must not receive provider secrets.

Code-motion batch rendering: `apps/desktop/src/canvas/motion/` owns persisted host tasks; `apps/desktop/scripts/motion-render-worker.mjs` owns isolated headless Chromium and FFmpeg; `packages/runtime/src/videoStudio/motionSequence.ts` validates shot grouping. Browser controls never own the batch renderer lifetime.
