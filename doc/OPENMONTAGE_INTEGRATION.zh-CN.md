# OpenMontage 参考接入：生产看板与阶段治理

## 参考与许可证边界

参考项目：<https://github.com/calesthio/OpenMontage>

调查版本：`9327439db69021ab4b0e2776729bf3b58fdb5a87`。

本次查看了其 README、`doc/ARCHITECTURE.md`、`pipeline_defs/cinematic.yaml`、`lib/checkpoint.py` 和 LICENSE，提取的是通用生产流程设计。本地实现为新编写的 TypeScript/React 模块，**没有复制其 Python、技能文件、YAML 或渲染器代码，也没有将 OpenMontage 作为运行依赖**。

OpenMontage 采用 AGPLv3。直接复制、修改、链接或服务化使用其代码的具体义务应另行进行法律评估；本次架构参考不代表对未来直接集成的许可证许可，也不构成法律意见。

## 已接入现有逻辑的部分

| 参考设计 | Jarvis 实现 |
|---|---|
| 分阶段生产与显式人工审批 | 方案/报价 → 脚本 → 分镜/角色 → 素材联系表 |
| 检查点与退回历史 | 可选 `project.production`、SHA-256 内容快照、审批/退回记录；沿用项目保存、JSON、ZIP 与工作流持久化 |
| Backlot 素材审阅 | 生产看板展示脚本/分镜正文及图像、视频、音频产物 |
| Delivery promise | 显式约定是否必须有视频素材、最低视频素材时间覆盖率、固定浏览器 MP4 导出器 |
| Pre-compose gate | 导出前检查审批、素材变更、视频覆盖率和时间线画面间隙 |
| 报价先于执行 | 手动填写本轮节点费用估计与本轮报价上限，报价或模型变更后重新审批 |
| 3D 产品路径 | 一键追加需求、脚本、分镜、Blender MP4 参考、视频节点（旧 PNG 节点保留兼容）；复用已实现的本地渲染服务和现有视频供应商适配器 |

没有宣称接入其全部 100+ 工具、700+ 技能、供应商评分、参考视频分析或自动 3D 世界生成。

## 使用

1. 启动完整本机预览 `pnpm --filter @jarvis/desktop preview` 或最新版 Electron 桌面端。
2. 进入视频画布，点击顶部 **生产看板**。
3. 可在现有画布点击 **启用生产审批**；也可点击 **追加产品 3D 流程（不执行）**。不会覆盖既有节点，也不会启动任何模型。
4. 填写创意需求，设置/绑定需要的模型，明确填写每个已绑定节点的预计费用（单位“分”，免费节点必须明确填 `0`），设置本轮预计费用上限。
5. 审阅当前方案与报价，点击批准。脚本节点可以手写，或单独批准运行模型生成脚本。
6. 审阅并批准脚本，再编写/生成分镜与角色设定，审阅后批准。
7. Blender 节点配置可信 GLB、镜头和分辨率，批准渲染。新草案 MP4 video 端口连接视频节点 video 端口；需支持参考视频的适配器和经用户授权的公网 HTTPS 素材地址。详见 `VIDEO_EXPORT_MODELING_MP4.zh-CN.md`；旧 PNG 路径兼容性见 `BLENDER_PRODUCT_WORKFLOW.zh-CN.md`。
8. 单独批准视频生成，查看素材联系表，核对造型、动作和授权，然后批准素材阶段。
9. 将选定素材编排到现有时间线。导出界面展示生产预检，导出函数自身也执行同样检查；不通过时不生成交付文件。

方案、模型/报价、脚本、分镜、素材内容改变后，相关批准及其下游批准失效。仅移动节点/视口不会撤销审批。退回历史保留，不会恢复旧审批来绕过退回。

未启用 `project.production` 的旧项目仍保持原行为，不强制迁移。

## 执行边界

- 单节点提交、带项目重试/恢复、Blender 服务入口执行生产阶段检查，不只禁用按钮。
- 整图执行先检查阶段审批；本期不在一个长流程中自动暂停并让用户跨阶段签字。规划阶段需要单独生成/审批，素材阶段审批齐备后才能批量执行媒体节点。
- 本期只有本机单用户流程治理，不是对不可信客户端的授权系统：JSON 中的审批记录没有服务端签名，也没有身份认证。多租户部署必须增加服务端权威审批状态和认证，不能依赖客户端传回的项目 JSON。
- 生产功能不会自动运行 OpenMontage、安装其依赖或将客户素材上传给它。

## 重要限制

### 预算不是支付账本

当前费用是用户提交的单轮估计，检查估计合计是否超过本轮上限。**尚未实现供应商实时报价、资金预留、实际费用核对或累计花费封顶**。不能把它宣传成防止所有重复调用或超支的金融控制。重做时需要重新核对报价；原有任务防重复逻辑仍继续生效。

### 视频覆盖率不是视觉运动检测

预检按时间线可见上层素材的类型计算时间覆盖，叠放在静态图片下的视频不计入。它不会分析像素，无法发现“MP4 内实际是静帧”、纯黑帧、人物畸变、音频静音或版权问题。片段淡入淡出、透明度和遮挡也需要人工检查。原有导出解码/尺寸/时长检查仍保留。

### 渲染和建模范围

仍使用原有浏览器 MP4 导出；没有引入 Remotion、HyperFrames、FFmpeg 或 OpenMontage 的 Blender world 工具。产品流程中的 Blender 输入仍为人工提供的可信 GLB，镜头参数由用户配置；脚本/分镜不是直接可执行的 Blender Python。

本机尚未发现 Blender、FFmpeg/ffprobe。真实 GLB 渲染、真实付费视频生成和成片视觉/听觉验收不在单元测试的证明范围内。

## 代码入口

- `packages/runtime/src/videoStudio/productionGovernance.ts`：合同、报价、内容快照、审批、预检、产品流程草稿。
- `apps/desktop/src/renderer/videoStudio/ProductionBoard.tsx`：看板与人工审阅。
- `apps/desktop/src/videoStudioExecutionService.ts` / `blenderRenderService.ts`：执行检查。
- `packages/runtime/src/videoStudio/workflow.ts`：整图计划检查。
- `apps/desktop/src/renderer/videoStudio/editing/exportTimelineMp4.ts`：交付函数检查。
- `packages/runtime/src/videoStudio/planner.ts`：将当前阶段及交付承诺提供给 AI，禁止 AI 自行构造审批。

SHA-256 来自新增的 MIT 依赖 `@noble/hashes@1.8.0`，不是签名或身份凭据。
