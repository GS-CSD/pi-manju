# Desktop Context

`apps/desktop` currently hosts the browser-first Studio UI and its local Node preview/service process. The historical directory name does not mean the active application is an Electron bundle.

## Ownership

- `src/renderer/`: browser UI and interaction state.
- `src/renderer/videoStudio/VideoStudio.tsx` owns project state and connects the workspaces to the Studio bridge.
- `src/renderer/videoStudio/canvas/` maps the project graph to React Flow nodes and edges and handles node presentation, connections and layout.
- `src/renderer/videoStudio/modeling/` contains the 3D scene editor, cameras, physics preview and browser scene recording.
- `src/renderer/videoStudio/editing/` contains the editing workspace, timeline operations, media checks and final MP4 export.
- `src/renderer/videoStudio/canvas/` contains React Flow nodes, graph connections, layout and node presentation.
- `src/renderer/videoStudio/agents/`, `projects/`, `providers/` and `production/` group Agent UI, project/history UI, provider/model UI and production review tools by function.
- `src/agent/`: Agent host modules grouped by role: `pi/` for Pi orchestration, `core/` for shared planning/reply logic, `autonomous/` for autonomous-node loops, `tools/` for host tool policy, and `skills/` for trusted playbooks. The isolated DSH worker source lives under `scripts/agent/dsh/`; Pi worker and shared resources live beside it under `scripts/agent/pi/` and `scripts/agent/shared/`.
- `src/canvas/`: canvas host modules grouped by function: `drafts/` for review-only proposals, `execution/` for approved node execution, `history/` for node/job history, `models/` for model-node handoff, `scene/` for scene validation and `workflow/` for persisted canvas scheduling.
- `src/agent/tools/`: host tool registry, schemas, approval policy, audit, safe error mapping and scoped workspace access.
- `src/agent/skills/`: trusted, read-only project Skills and their model descriptions.
- `src/media/` owns reference uploads, signed delivery URLs and local media reads. The renderer uses the browser-safe configuration types and limits in `mediaStorageTypes.ts`.
- `src/`: host domain modules and adapters, project database, model credentials and preview bridge composition.
- `scripts/`: dev and preview gateway startup, production renderer/gateway builds, environment loading and local run helpers.
- `public/`: static application assets only; no user media or credentials.

Use `VideoStudioBridge` as the renderer/host boundary. Preview HTTP methods must stay on the explicit bridge allowlist. Provider secrets belong in host-side secret stores and must not enter project snapshots, logs or renderer model state.

Tests live beside the application in `src/__tests__` and `src/renderer/__tests__`. Prefer service tests for persistence/approval behavior and renderer tests for visible user workflows.

Renderer modules depend on the `VideoStudioBridge` interface, not on `src/agent/`. Pi/DSH orchestration depends on the tool registry interface and composes domain handlers. Tool schemas and approval policy stay in `agent/tools/`; keep Skills descriptive and permission-neutral. Keep new host modules under a cohesive domain directory when the domain has multiple files, and use the `src/` root only for cross-domain host adapters and shared composition.
