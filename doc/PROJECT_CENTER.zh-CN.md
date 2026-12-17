# 项目中心

从启动器选择 AI Video Studio 进入项目中心；工作区顶部「项目中心」或项目名称旁下拉按钮可以返回。返回前先保存项目与 Agent 对话，生成/审批/导入或未核对 Blender 任务时不可切换。

## 功能

- 项目卡片、名称搜索、分页、更新时间、状态和节点/素材/片段统计。
- 「新建项目」填写名称、创作简介、画幅/帧率，创建并进入空项目；SQLite 同事务分配独立 Pi 实例。不复制其他项目内容，不自动调用模型。
- 「编辑项目」修改名称、简介、交付画幅/帧率和封面。封面从本项目图片选择；可信生成图片走本机图片接口，本地导入图片按 projectId+assetId 从 IndexedDB 读取。远端签名 URL 和失效 Blob 地址不自动请求；不存在的本地文件显示占位。SVG 活动文档不作为导入封面嵌入。
- 修改画幅/帧率更新 renderSettings 与 timeline.fps，不改变已保存片段秒数/源素材、不重新生成视频。修改画幅才更新 brief.aspectRatio，避免只改名称时改写已有创作约束。
- 「进入工作区」从数据库读取最新完整项目并沿用显式历史恢复保护，不自动批准/重新提交旧任务。
- 「归档」须再次确认，软隐藏记录，保留任务、聊天、节点历史与文件。当前 active 项目不可归档，先进入其他项目。尚未提供归档恢复 UI。

## 数据与并发

`VideoProject.coverAssetId` 是可选字段，旧项目无需迁移即可由新版读取。`studioProjectInfo.ts` 只修改显式信息字段和 revision/time；节点、资产、片段与 Pi identity 保持不变。

`loadProjectCatalog({offset,limit,query})` 在 SQLite 参数化搜索标题并分页，不受旧历史最近20项限制。摘要不传完整 graph/assetIndex，搜索 %、_、\\ 按字面处理。损坏记录提示而不覆盖，也不伪造空库。

表单使用读取版本做乐观保存，冲突拒绝。当前项目的信息保存同步宿主版本、saved snapshot 和 renderer project；项目中心暂停编辑器自动保存/媒体恢复/任务查询，防止旧内存状态回写覆盖。未命名占位 project_current 不自动落库。

## 当前 Preview 上线限制

macOS Preview 的素材模型 SecretStore 当前为内存模式；重启后台会丢失暂存凭据，必须先得到用户确认并安排重新绑定。不要为了上线项目页面擅自重启。

新前端在旧后台明确返回「未知的 Studio 操作」时使用最近20项目兼容列表，禁用封面编辑并显示说明；其他数据库错误不会回退。新建/名称/简介/画幅/帧率/进入/归档沿用现有接口正常工作。完整分页与 coverAssetId 保存需要新版后台。新 Native 程序、新 Preview 进程已构建；旧运行进程不等于新接口已经启用。2026-10-13用户确认后已安全重启60219新版后台，实际catalog接口已返回完整分页结构，不再处于最近20条兼容模式；未在用户项目中写入封面进行验收。

## 文件

- `apps/desktop/src/renderer/videoStudio/ProjectCenter.tsx`、`projectCenter.css`、`ProjectCover.tsx`
- `apps/desktop/src/studioProjectInfo.ts`、`projectDatabase.ts`
- `useProjectDatabase.ts`、`VideoStudio.tsx`、`App.tsx` 与 Electron/Preview 桥接

验证使用独立临时 SQLite；浏览器覆盖27项目、多页、四种屏幕尺寸、名称/简介/画幅/帧率/封面保存、Pi identity、创建空上下文、确认归档、数据库失败与重开。不会用真实项目做自动付费验证。
