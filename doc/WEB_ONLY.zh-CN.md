# 仅网页端

Electron桌面壳已从工作树中移除，保留原来的浏览器前端和 Node API。浏览器UI源码仍位于 `apps/desktop/src/renderer`，API服务位于 `apps/desktop/scripts/preview-with-ai.mjs`，目录名暂保留以避免迁移本机数据库路径和配置。

## 启动与构建

```sh
pnpm install
pnpm --filter @jarvis/desktop build
PORT=60219 pnpm --filter @jarvis/desktop start
```

访问 `http://127.0.0.1:60219/`。画布节点在 Node 宿主内执行。浏览器以本机服务作为可信宿主；OS级本机桌面自动化不再提供。按现有host审批策略控制的web Agent终端工具与专用服务工具仍保留，不要把它们称为Electron IPC。


## 2026-10-30本机检查大小

单位由macOS `du`报告，1 MiB=1024 KiB；`du -sh`四舍五入：

| 范围 | 大小 | 说明 |
|---|---:|---|
| 完整工作树 | 约1.91 GiB | 含源码、依赖、构建、Git关联目录和用户临时文件；不是发行包 |
| `node_modules` | 约608 MiB | 开发/构建依赖；不应直接随浏览器应用发给用户 |
| `.git` | 约159 MiB | Git对象/历史；非运行时应用 |
| `apps/desktop/dist/renderer` | 约21 MiB | 网页HTML/JS/CSS/公开素材；包含当前public资源，是否发布前需筛查 |
| `apps/desktop/dist/server` | 约22 MiB | Node API网关及source map；运行需Node与服务端包依赖 |
| `apps/desktop/src` | 约2.8 MiB | TS/TSX/CSS源码（实际文件字节，可能受稀疏目录计量影响） |

未包含于dist计算：Git历史、`.tmp`、`.worktrees`、其他参考仓库/输出、个人Recovered media。`public/recovered-media`已忽略Git，但当前Vite renderer会复制它，因此若该目录存在，21/44MiB会随其增加，且个人片源可能进入发布物。发布前必须从临时干净副本构建或显式排除这些资产，核对dist清单和授权。

当前Linux/Windows发行构建、Node生产依赖裁剪、安装器/容器、签名和供应商生产配置尚未完成；不能将44MiB说成跨平台最终下载体积。

## 移除记录与验证

Electron main/preload/IPC、桌面命令执行器、专用构建/测试与启动脚本先移至仓库外保护归档：`~/jarvis-desktop-removal-backup/20261030-104337`，而不是删除网页源码。npm manifest/lock已移除Electron运行时依赖；lockfile还保留`electron-to-chromium`作为其他前端工具的浏览器兼容元数据，不包含Electron运行时；终端/网页API能力按原边界保留。


历史排查时，全量既有 `App.test.tsx` 的AgentHub测试约30项失败（随后已拆分、留档并更新，详见后续校正）：断言还期待旧的`General Agent`首页，而当前App预存改动显示新的creative-home。独立单个terminal旧测试同样在入口处因旧UI断言失败，未将其归咎于Electron移除；修改过的web terminal typed test未运行成功验收。工作区包含大量预存未提交改动，详见 `/tmp/jarvis-web-only-before-status.txt` 和 `/tmp/jarvis-web-only-final-status.txt`，不能据此宣称全仓干净。

旧Preview端口60219重启前无人监听，上一轮启动了web-only服务PID30626。后续修复只在隔离端口61239运行只读API测试并关闭测试进程；没有重启60219，在线进程仍可能是修复前版本。重启仍需核实任务/用户同意及内存凭据损失，不将本次继续清理当作无限重启授权。

## 后续校正

上一轮曾以函数起止切片误删网页公共helpers和Agent调度，只有首页/Studio冒烟检查未覆盖此错误；已恢复JSON响应/请求读取/错误辅助、原网页Agent循环、终端安全检查和带同源/范围/容量限制的工作流WebSocket。参考Git HEAD逐函数恢复，保留当前网页化/其他未提交改动，未恢复已移除的Electron、桌面自动化或OpenHarness。

新构建33项针对性测试通过，类型检查/构建通过。隔离真实服务只读验证`/`、model-config、skill-stats、memory均200且JSON可解析；不请求推理/执行终端。随后已处理App旧首页契约：保留10项仍有效的AgentHub展示测试，30项依赖退役入口的集成测试留档，并新增当前App入口4项；与WorkspaceLauncher/网页API/WS共6文件35项通过。类型检查通过，不能据此宣称全仓通过。

最新按单独`du -sk`测量：dist=44988 KiB（43.93 MiB），renderer=21120 KiB，server=23272 KiB，agents=588 KiB；完整目录2006860 KiB、node_modules622316 KiB。目录可能含硬链接，父子目录/多次构建与测量时间会影响统计，不把磁盘占用等同压缩下载量。上一轮最后测到34436 KiB却回复约43MiB，口径不一致，已校正；这不是“精简后的最终发行包”。
