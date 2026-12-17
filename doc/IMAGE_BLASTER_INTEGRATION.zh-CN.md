# Image Blaster → Jarvis（Studio 集成）

参考仓库：https://github.com/neilsonnn/image-blaster
参考版本：`4acb43ba126a12358f71838d1b1a05e856b10eaf`。

本阶段按其静态环境 / 动态对象 / 音效分离思路实现 Jarvis 自有 runtime 接口；未复制上游代码或引入其 React viewer、Bun workspace、Claude skills。

## 使用入口

1. 在主进程环境或 `.env.local` 配置 `JARVIS_IMAGE_BLASTER_ASSET_HOSTS`，值为供应商实际产物 CDN 的**精确域名**，逗号分隔；不能填 URL 或通配符。默认空白会拦截付费提交。配置变更需用户自行确认重启后端，本次未重启现有进程。
2. 在新版 Studio 工具栏点击「图片转 3D」。打开时先保存当前项目；数据库不可用则拒绝打开。
3. 在面板的「API Key 与下载域名配置」填写独立 FAL / World Labs Key。Electron 复用系统加密 SecretStore；非 Windows Preview 只在内存中保存 Key，重启后需重填。Key 不写入项目、浏览器存储或返回状态。
4. 导入 ≤512 KiB PNG，或选择本项目输出目录内的 PNG。导入只写本地 sidecar 文件并向项目加入 file URI + checksum，不上传、不把二进制塞进 SQLite snapshot。任意本地路径、外部图片 URL、blob URI 不作为后端源图读取入口。
5. 填写静态环境、动态物体和可选音效，保存计划（本地、不生成）。计划在同一 SQLite 的 `image_blaster_drafts` 中保存并有乐观锁；关闭重开保留对象 ID 与参数，提交前也会保存。
6. 点击单个步骤的「审阅并提交」。在主进程创建的审批卡片中核对模型、描述、输入 hash、目标服务与未知费用，然后明确批准或拒绝。审批 90 秒过期；项目 revision 变化时不可批准旧请求。拒绝不 POST，可以显式重新审阅；unknown 不能自动重提。
7. 在本项目任务列表手动「查询 / 下载此任务」。不存在后台自动付费 fan-out。生成成功且本地产物保存后，才允许依赖步骤继续；建议完成生成链路前不要修改项目 revision。
8. 已成功生成的动态 GLB 可以选择已有 Blender 节点，点击「交给 Blender（不渲染）」。仅改参数并使下游失效；之后仍需在 Blender 面板单独批准本机渲染。SPZ 与音效暂仅交付文件路径，不自动导入场景/时间线。

本入口是独立单步审批流程，**不继承生产看板的报价/预算封顶**。费用未知，不提供一键无审批批量生成。

## 已实现

从 `@jarvis/runtime/videoStudio` 或 `@jarvis/runtime/videoStudio/browser` 导入：

- `planImageBlaster(project, input)`：校验项目图片，生成 clean plate、Marble 世界、对象参考图、Hunyuan 网格和 ElevenLabs 音效的依赖计划。默认 50,000 面、PBR 开启。无网络或项目修改。
- `executeImageBlasterStep(plan, stepId, artifacts, host)`：一次执行一个步骤；依赖图片缺失时拒绝执行；先调用可信 host 的审批函数，再调用生成适配器。失败不自动重试，不自动执行整个计划。
- `attachImageBlasterModel(project, plan, artifact, nodeId)`：将 GLB 路径交给已有 `blender.render` / `blender.video` 节点；目标和下游标记 stale，重新要求审批。存在活动任务则拒绝修改。

GLB、OBJ、SPZ 不伪装成 Studio 图片资产。产物使用独立 `ImageBlasterArtifact` 清单；MP3 也暂不自动写入时间线。Blender 本机渲染仍走现有校验与审批。

## host 契约

`approve` 接收项目 ID、源素材 ID、步骤内容与依赖产物的副本；host 必须基于真实来源及费用/上传提示完成审批。不能让模型自己返回批准。

`generate` 由桌面主进程或后台实现，负责凭据、源图片解析、上传审批、API 调用、任务持久化、取消、超时、安全下载和文件校验。runtime 中的模型名是计划标识；桌面适配器将 nano-banana 映射到实际 endpoint。

runtime 只检查返回产物的步骤 ID、格式与非空路径，并非安全下载器、文件内容校验器或审批存储。路径不能直接视为可信文件；GLB 进入 Blender 时仍须受其现有服务验证。调用者负责保存计划、产物、项目修改和 revision。

## API 客户端

`apps/desktop/src/imageBlasterProvider.ts` 提供主进程专用 `createImageBlasterProvider`：

- `submit` 映射 nano-banana-2/edit、Hunyuan 3D、ElevenLabs SFX、Marble 1.1 请求，调用注入的真实审批函数后才读取现有 SecretStore。
- `poll` 单次查询，无后台循环。成功返回远端原始结果元数据，**不是**本地产物。
- `cancel` 仅对 FAL 返回的可信取消 URL 发送 PUT；World Labs 未确认取消协议，明确拒绝，停止查询不代表停止收费。
- 固定 API 主机，FAL 回调 URL 校验 HTTPS/origin/request ID；请求禁止重定向。默认 30 秒超时、支持 AbortSignal、响应元数据限 2 MiB、错误脱敏、不自动重试。
- 图片仅接受最长 14 MiB 编码的 PNG/JPEG/WebP data URI，拒绝本地路径和任意源 URL。实际图像内容仍需 host 校验；审批函数必须覆盖本次图片上传和费用。
- 返回可序列化 task handle，不含凭据和源图片；调用方仍需实现持久化和项目权限检查。原始结果可能包含敏感 URL，不应直接放入日志或共享网络。

客户端仅提交远端任务，不能把提交当成生成完成。下面的主进程协调器负责后续持久化与本地产物交付；runtime 的同步单步执行回调仍不是 UI 的异步任务管理接口。

## 持久化协调器

`apps/desktop/src/imageBlasterService.ts` 提供 `createImageBlasterService`，注入项目数据库、已配置审批的 provider、artifact store 以及可信源图片解析器后使用：

- `start(config, stepId, dependencyJobIds)` 从数据库读取正式项目、重建计划并验证依赖。派生步骤只使用同项目、同源图片、同 revision、同参数且已成功下载的依赖产物；PNG 再读时校验 checksum，拒绝符号链接并限制大小。
- 使用现有 `projects.sqlite` 的新增 `image_blaster_jobs` 表及事务队列；任务版本乐观锁、项目隔离、归档保护。不会创建第二个数据库。
- POST 前持久化提交意图，收到返回后保存 task handle；源图片和凭据不写入任务记录。相同项目、revision、源图片字节、步骤和依赖形成 work key，数据库唯一约束阻止重复付费提交。
- 网络中断或无法保存 handle 时保留 unknown 状态；重启发现只有提交意图而无 handle 时不自动重新 POST。明确的审批拒绝记为 rejected，重新审阅可复用该记录且仍须重新审批；unknown 需人工核对，未提供强制清理/重新扣费入口。
- `poll(projectId, id)` 是显式单次查询；远端成功后才下载文件，全部通过检查并写入本地后标记 succeeded。下载失败保留 downloading，可显式再次查询下载，但不重新提交生成。
- `cancel` 只发远端取消请求，状态为 cancel-requested，不声称停止计费。取消不支持或失败时仍需核对远端。单服务实例内同一任务操作互斥；多进程查询不提供分布式租约，应用应只实例化一个协调服务。
- 不自动改项目、Blender 参数或时间线；将产物应用到项目仍需用户审批与 revision 保存。

## 下载边界

`apps/desktop/src/imageBlasterArtifacts.ts` 仅提取明确的模型/图像/音效/世界输出字段，不递归扫描任意 URL。可信主进程必须明确配置 `allowedHosts` 精确域名，默认不自动放行任何 CDN。

- HTTPS、公网 IPv4 DNS 校验并将地址固定到连接；拒绝私网、回环、链路本地、保留地址及混合 DNS 答案；不跟随重定向，不发送 API 凭据、cookie。仅支持 IPv4 下载。
- 每文件最多 64 MiB，HTTP 请求 30 秒超时（不包括系统 DNS 解析时间），每任务最多 20 文件；支持 AbortSignal。
- GLB 复用 Blender 的自包含内容校验。PNG/MP3/SPZ 目前只做大小及格式头检查，SPZ gzip 解压有上限；**不是完整图片/音频/点云解码或安全沙箱**。正式预览/上传前应补充解码验证。OBJ 暂不自动交付。
- 输出路径使用主进程 root、合法项目 ID 和随机目录，不使用远端文件名；项目目录拒绝符号链接，文件 0600、目录 0700，临时文件原子 rename，失败清理该次下载目录。不能防御同用户恶意进程的所有文件系统竞态。
- 当前没有崩溃遗留文件 GC；若下载后 SQLite 最终保存失败，可能留下未引用的私有目录，不能把它当作已交付素材。

## 主进程与 Preview 接线

`apps/desktop/src/imageBlasterBridge.ts` 统一组装 provider、artifact store、数据库与审批队列。Electron 在既有主进程服务中实例化，所有新增 IPC 都复用主 frame/origin 校验；preload 只暴露明确方法。Preview 通过显式 allowlist、同源 JSON POST 与自定义 header 校验；错误不回显 Key/请求体。审批接口只给可信 UI，不注册为模型可执行工具。

主进程源图解析只接受已保存项目中的合法 PNG，file URI 还必须位于本项目输出目录，并校验格式头和已有 checksum。源图导入本地 API 不会触发网络；仍需后续单步上传审批。

## 尚未完成

- 内嵌 Agent 工具入口（目前仅可信 Studio UI 操作）。
- 完整媒体解码验证、unknown 人工核对/恢复 UI、遗留文件 GC。
- SPZ viewer、音效时间线自动导入、工作区迁移时的 3D sidecar 打包。
- 真实供应商账号端到端生成验收。

UI、IPC、Preview 和主进程代码已连接，但本次**没有重启现有服务、输入真实 Key、上传图片或进行收费调用**。协议依据上述上游固定版本核对，仅以 mock 网络验证，未证明供应商当前账号权限与服务可用性。

## 验证

- `packages/runtime/src/__tests__/imageBlaster.test.ts`：计划依赖、参数、跨项目校验、审批拒绝、产物类型、无自动重试、Blender 分支失效及活动任务保护。
- `apps/desktop/src/__tests__/imageBlasterProvider.test.ts`：全部使用 mock fetch；验证四类请求映射、先审批后凭据、URL 防护、状态查询、取消、错误脱敏、响应限额及预取消请求。
- `apps/desktop/src/__tests__/imageBlasterService.test.ts`：真实临时 SQLite + mock provider/下载，覆盖重启继续查询、重复提交拦截、unknown 状态、依赖、项目隔离、归档、版本冲突、下载恢复及取消语义。
- `apps/desktop/src/__tests__/imageBlasterDownload.test.ts`：mock DNS/HTTPS，验证 DNS 地址固定、混合私网地址拒绝、重定向拒绝及预取消。
- `apps/desktop/src/__tests__/imageBlasterBridge.test.ts`：本地 PNG sidecar、独立凭据状态、真实审批队列、拒绝后重新审阅、项目变化拦截、域名配置及 SQLite 计划恢复/冲突。
- `ImageBlasterPanel.test.tsx` 与 `VideoStudioDatabase.test.tsx`：工具栏入口、无隐式生成、先保存再单步提交、审批拒绝、计划恢复、Key 清空、GLB 交接不渲染。
- Preview 边界测试覆盖全部新增方法的同源保护及 Key-bearing 错误脱敏。
- 桌面 typecheck、独立临时目录内的 renderer 生产构建和 main/preload 构建通过。未改动正在运行的 dist 或重启服务。
- 扩大 VideoStudio 回归时有两项既有断言失败（服务商选项预期 7 实际 8、主视觉文本多处匹配）。`.scratch/image-blaster-integration/baseline.vitest.config.mjs` 在内存去掉本次 VideoStudio 增量后，两项仍以相同断言失败；未修改原断言掩盖问题。此前 runtime 全量 typecheck 也在其他测试文件报告类型错误，本次不修改无关文件。
