# 只读 Blender Gateway：自动化技术验收

在仓库根目录运行：

```sh
corepack pnpm test:blender-gateway
```

需要已安装的项目依赖，以及项目要求的 Node/pnpm。命令不安装或启动 Blender/Gateway，不需要服务商凭据，不调用真实视觉模型。

## 检查什么

- 页面与真实 `previewBridge`：显式授权、模型选择、相机/帧参数传输、取消及迟到结果。
- 真实本地 HTTP：Studio 同源校验 → 生产只读适配器 → Gateway 协议测试服务器 → 留存 PNG/机位/帧指纹 → 复核 → 重启恢复。
- 重启后重复 capture/review 不再次取帧或调用模型；取消状态持久保存；同像素但帧/矩阵变化拒绝复核。
- 原 Pi/DSH、审批、场景截图、代码视频及剪辑相关定向回归。

固定测试清单见 `config/blender-gateway-acceptance.mjs`，专用 Vitest 配置限制并发且不重试失败。验收命令先跑类型检查，再执行测试并核验完整报告；缺文件、空测试、跳过/todo、失败或格式不正确的报告均不能通过。它不代替 `pnpm test` 全仓测试。

## 报告

输出目录：`.scratch/harness-blender-integration/acceptance/`

- `result.json`：受限技术结论、计数、失败阶段与边界说明。
- `result.md`：人可读摘要。
- `vitest.json`：本轮原始测试结果，便于排查测试失败。

命令退出码非零就代表技术验收未通过；不能因看到旧报告或部分测试为绿而忽略退出码。运行前清除同目录旧结果，同时运行同一验收会被拒绝。收到 Ctrl+C 或 SIGTERM 时，验收命令取消正在执行的检查，写入失败报告并释放锁。若强制终止留下 `.lock` 时，先确认旧验收及其子进程都已停止，再人工清理该锁并重新执行，不自动重试。

CI 中独立的 `Blender Gateway technical acceptance (simulated)` job 执行同一命令并保存报告artifact。原有构建、Docker与全量测试job保留；本地命令通过不等于远端CI已执行或全仓测试全绿。

## 不代表什么

报告始终标明：

- `scope: simulated_gateway`
- `realGateway: not_run`
- `visualAcceptance: not_assessed`
- `sceneFingerprint: unavailable`
- `installedOrStarted: false`

技术测试通过不等于真实 Blender 联通、真实成片视觉/声音质量通过，也不能提升任何证据的 `current` 或 `acceptance`。当前 Gateway 不提供完整原子场景指纹，因此外部观察仍不能验收当前 Studio 计划。
