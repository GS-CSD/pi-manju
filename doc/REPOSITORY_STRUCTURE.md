# Repository Structure

This is a pnpm workspace. Its stable dependency direction is:

```text
apps/desktop --------------------+
       |                          |
       v                          v
packages/runtime -----------> packages/shared
```

## Workspace packages

| Path | Responsibility | Notes |
| --- | --- | --- |
| `apps/desktop` | Browser-first creation UI, local Node host, preview gateway and local persistence | The directory name is historical; the current run target is a web application. |
| `packages/runtime` | Shared Studio domain model, schemas, graph, provider contracts, jobs, workflow and timeline rules | Browser entry isolates UI-safe exports from Node-only persistence/jobs modules. No desktop UI or secret-store imports. |
| `packages/shared` | Small cross-package event/type contracts | Keep platform-independent. |

## Documentation and configuration

`doc/README.md` indexes maintained documentation. The context map, module context descriptions and contribution guide live under `doc/`; root README and AGENTS remain discovery entrypoints.

`config/` contains the shared TypeScript base, Vitest configuration, Dockerfile/Compose files, and `.env.example`. See [configuration locations](CONFIGURATION.zh-CN.md). Per-package `tsconfig.json` files retain source-relative include paths and extend the central base. Root package manifests, workspace/lock files and tool-discovered dotfiles retain their standard paths.

Install and stop scripts explicitly select `config/docker/compose.yaml` with the repository as the Compose project directory. Build contexts, user data, logs and encryption-key mounts therefore continue to resolve from the repository root.

## Desktop source layout

```text
apps/desktop/src/
  agent/                     Pi/DSH host integration, tools and trusted Skills
    pi/                       Model session lifecycle, tool composition and Pi chat migration
    tools/                    Tool schemas, policy, approvals, audit and workspace access
    skills/                   Trusted read-only project playbooks and Skill discovery
  renderer/                  Application shell and renderer entry points
    videoStudio/              Studio entry point, project state, provider setup and shared UI
      canvas/                 Graph rendering, node cards, connections, inspectors and layout
      modeling/               Editable 3D scenes, camera paths, physics previews and scene MP4 recording
      editing/                Final editing node, timeline, tracks, subtitles and timeline MP4 export
      agents/                 Agent chat, tools and execution UI
      projects/               Project library, history, persistence and project database hooks
      providers/              Provider settings and model selection
      production/             Production review, shot continuity and quality analysis
    agentHub/                 Agent task workspace and navigation
    __tests__/                Renderer interaction tests
  media/                      Reference uploads, signed delivery and local media reads
  __tests__/                  Host service, persistence and security tests
  canvasNodeAgent.ts          In-process node dispatch and execution traces
  videoStudioBridge.ts        Renderer-to-host interface
  videoStudioPreview.ts       Local preview adapter and HTTP bridge allowlist
  projectDatabase.ts          Local project and chat persistence
  videoStudioService.ts       Provider connection and credential adapter
  videoStudioExecutionService.ts Provider jobs, polling and workflow adapters
  <domain modules>.ts         Host-side Studio features grouped by domain name
```

`agent/` is the host Agent module. `pi/` orchestrates model sessions and composes Studio tools. `tools/` is the only layer that defines model-callable tool schemas, read/approval/user-only policy, approvals, audit and scoped workspace operations. `skills/` supplies trusted instructions and descriptions, and never grants tools or permissions. `renderer/` may call host capabilities only through `VideoStudioBridge`; it does not import `agent/` implementations.

Host files that form a cohesive feature use a lower-camel domain prefix, such as `videoStudioService.ts`, `videoStudioExecutionService.ts` and `videoStudioPreview.ts`. New behavior belongs in the narrowest owning domain folder. Avoid adding more unrelated modules to the `src/` root. Move an existing root module only when its callers can use a stable domain entry and the move does not create a dependency cycle.

`apps/desktop/scripts/server/http.mjs` owns shared HTTP primitives; `server/progress.mjs` owns isolated SSE/WebSocket channels, same-origin upgrade validation and workflow subscriptions. Both can be imported without starting the service. Development and production entrypoints compose these modules.

`scripts/build-renderer.mjs` uses an explicit public-asset publication list. Git-ignored local media is also excluded from production output.

The Docker Compose user installation builds and packages the Node host. It publishes only on loopback, mounts project data separately from its AES-GCM master key, and runs the container as the invoking local UID where supported. Stop operations preserve both mounts.

The host validates input and owns secrets. Runtime code owns deterministic domain rules. The renderer only receives the bridge contract and safe summaries. Paid or consequential execution stays behind the existing approval flow.

## Local-only paths

The root `.gitignore` excludes `.env*` except `config/.env.example`, local `.jarvis-*` JSON settings, Studio preview databases/media, build output, `output/`, `.tmp/`, OS metadata, and downloaded source snapshots. Never bypass those exclusions to add user state or provider credentials to a commit.

The repository includes the install and modeling Skills under `.agents/skills/`. Other personal Skills are ignored. Markdown specifications and issues under `.scratch/` are versionable.

## 产物位置

| 产物 | 生成位置 | 用途 |
| --- | --- | --- |
| 网页与示例工作流 | `apps/desktop/dist/renderer/` | Vite 构建的页面、JS、CSS，以及发布清单选中的静态文件 |
| Node 服务、Agent 与 Skill | `apps/desktop/dist/server/`、`dist/agents/` 和 `dist/skills/`（同一 dist 根目录） | 预览服务、Pi/DSH worker 和运行时建模说明。可以从源码重新构建 |
| 项目数据库与素材 | 本机服务默认 `apps/desktop/.jarvis-video-studio-preview/`，Docker 默认挂载仓库的 `data/` | `projects.sqlite` 保存项目，`outputs/` 保存服务生成的文件。Blender 视频在 `outputs/<项目 ID>/<任务 ID>/scene.mp4`。本机可用 `JARVIS_DATA_DIR` 指定数据目录 |
| 浏览器生成的视频 | 浏览器 IndexedDB 和用户选择的下载位置 | Three.js 导出回填画布时，视频按项目和素材 ID 保存。下载成片时由浏览器决定保存位置 |
| 本机交付文件 | `output/` | 本工作区已有成片 MP4 和配套 SRT 字幕 |
| 运行日志 | `logs/` | 服务进程按时间戳分别写入标准输出和错误日志 |

## Process logs

`pnpm start`, `pnpm dev` and `pnpm preview` preserve terminal output and write separate stdout/stderr logs into root `logs/`. Each launch uses a UTC timestamp, service name and process ID, for example `20261117-034237-123Z-web-9585.stderr.log`. Windows launchers use the same directory with a timestamp and unique run identifier. Status scripts list the timestamped error logs. Existing logs are retained on subsequent launches.

`JARVIS_LOG_DIR` can override the Node log directory. Docker Compose mounts host `./logs` at `/logs`, which stays writable with the container's read-only root filesystem. Logs are excluded from Git and Docker build inputs. Project history, credentials and generated media stay in their existing data directories.

## Verification entry points

- `pnpm typecheck`: shared, runtime and desktop TypeScript checks.
- `pnpm test`: repository Vitest suite.
- `pnpm build`: typecheck and production renderer/preview gateway builds.
- `pnpm dev`: Vite renderer development with lightweight chat/discovery routes.
- `pnpm start`: built local service with the complete Studio bridge; `pnpm preview` builds it first.
