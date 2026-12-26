# pi-漫剧

一个本地优先的视频与漫剧创作工作空间：用画布组织剧本、角色、场景、图片、视频、配音和剪辑；模型由用户配置，生成任务经过明确审批。

## 作品演示 · 机甲空降

驾驶员从运输机一跃而下，穿过云层，在空中完成机甲组装。全片由 12 个镜头剪成，时长 15 秒。

[![机甲空降的 15 秒无声预览，点击下载带原声的 MP4](doc/showcase/mecha.webp)](https://raw.githubusercontent.com/GS-CSD/pi-manju/main/doc/showcase/mecha.mp4)

[下载带原声的成片（网页压缩版）](https://raw.githubusercontent.com/GS-CSD/pi-manju/main/doc/showcase/mecha.mp4) · MP4 · 1920 × 1080 · 24 fps · 3.9 MB

### 从分镜到视频

下图截自这部短片的工作流。左侧的镜头描述和首帧汇入单镜分镜，中间的分镜表按时间排列 12 个镜头，右侧的视频节点可逐段预览。最后在时间线上调整切点，导出成片。

[![工作流局部，展示首帧、分镜、12 镜分镜表和前两段视频预览](doc/showcase/workflow.png)](doc/showcase/workflow.png)

## 安装使用

推荐 Docker 安装。主机无需安装 Node.js 或 pnpm。先安装并启动 [Docker Desktop](https://www.docker.com/products/docker-desktop/)（macOS/Windows），或 Docker Engine 与 Compose plugin（Linux）。

macOS / Linux：

```sh
./tools/install.sh
```

Windows PowerShell：

```powershell
.\tools\install.ps1
```

安装完成后打开 [http://127.0.0.1:60219](http://127.0.0.1:60219)，然后在模型设置里添加服务商和模型。首次安装会下载依赖并构建本机镜像，需要一些时间。

视频节点支持本地首帧和上游图片。图片保存在本机，兼容的模型可以直接接收图片数据。远程模型引用视频时请提供可访问的 HTTPS 链接、已有平台素材 ID，或使用[服务器签名地址](doc/MEDIA_STORAGE.zh-CN.md)。

如果默认端口被占用：

```sh
HOST_PORT=60220 ./tools/install.sh
```

PowerShell 使用 `$env:HOST_PORT = "60220"` 后再执行安装脚本。服务仅映射到本机回环地址，不会默认暴露到局域网。

停止服务：`./tools/stop.sh` 或 `tools\stop.ps1`。这只停止容器，不删除项目或密钥。

**备份**：项目、任务和生成素材保存在 `data/`；服务商凭据以 AES-256-GCM 加密，密钥单独保存在 `.secrets/master.key`。备份和迁移时必须一起保留数据目录与密钥文件。不要上传或分享密钥。如果已有加密凭据而密钥丢失，请从备份恢复原密钥；重新生成密钥无法解密旧凭据。

Docker 安装包含 Studio、在 Node.js 内执行的画布节点与供应商工作流，不包含 Pi CLI/SDK 或 Codex CLI。需要这些 Agent 引擎时，使用下方源码运行方式，并准备对应本机运行时。

仓库内的 [安装 Skill](.agents/skills/install-project/SKILL.md) 可指导 Codex 完成环境检查、安装、端口处理与启动验证。

## 画布依赖与局部执行

选中目标节点，打开「项目操作 → 运行到选中节点」。提交前会显示执行、复用和跳过的数量。系统沿输入向上查找，遇到可用结果就停止回溯，共享上游只执行一次。其他分支和目标之后的节点留在画布上。要处理整张画布，请用「运行流程」。

例如，第二镜需要第一镜的视频尾帧，第一镜已经完成时，系统会复用这段视频，只生成第二镜。若给第二镜上传了首帧，就不需要为了提取尾帧而生成第一镜。

画布检查连线时也会考虑分镜图片顺序和视频尾帧接续。旧项目出现循环依赖时，橙色虚线标出环路上的连线。点击「检查并修复环路」查看建议断开的线，确认后才会保存修改。节点和素材会保留，受影响的结果可能标为过期。

## 源码运行

使用 Node.js 24.14.1 和 Corepack（仓库指定 pnpm 11.0.8）。Windows PowerShell、macOS 和 Linux 命令相同：

```sh
git clone https://github.com/GS-CSD/pi-manju.git
cd pi-manju
corepack pnpm install --frozen-lockfile
corepack pnpm start
```

`start` 启动完整 Studio（含本地数据库和宿主接口），默认地址为 [http://127.0.0.1:60219](http://127.0.0.1:60219)。默认端口被占用时会自动换用可用端口，请以终端输出的 URL 为准。源码运行时，数据默认保存在 `apps/desktop/.jarvis-video-studio-preview`。

首次启动会自动构建缺失的前端或宿主。完整宿主**先初始化项目库，再对外提供服务**：自动创建数据目录和 `projects.sqlite`，建立表、索引和版本元数据，迁移旧版聊天记录；空库不生成示例项目。无需手工建库、备份或点重试。再次启动会沿用原数据库，遇到比客户端更新的数据库版本则拒绝覆盖。Docker 使用挂载的 `data/`，源码方式使用上面的默认目录或 `JARVIS_DATA_DIR`，两种方式不会自动合并项目。

`start` 会复用已有构建产物，不检查源码变更。更新源码后可用 `corepack pnpm preview` 重新构建并启动。

`corepack pnpm dev` 仅供前端开发，默认端口 `5173`，提供 Vite 热更新，保留 AI 对话、模型发现和进度接口，但**无项目数据库**。创建、保存或打开项目请使用 `corepack pnpm start`。

### 首页能打开，但项目中心无法读取

1. 先保留未保存的编辑。在旧 `dev`、`start` 或 `preview` 的终端按 `Ctrl+C` 停止重复服务，不要删除数据库或浏览器存储。若更新过源码，先运行 `corepack pnpm build`，再运行 `corepack pnpm start`。
2. 打开终端打印的「完整 Studio」地址（以实际端口为准），别沿用旧标签页。必要时强制刷新（Windows：`Ctrl+F5`，macOS：`Cmd+Shift+R`）。
3. 在该地址后加 `/health`。完整服务在数据库初始化成功后返回 HTTP 200 和 `{"ok":true,"mode":"studio","studioBridge":true}`；`frontend-dev` 是开发页面，返回网页或缺少标记可能是旧服务。健康检查只反映启动初始化结果，不代替实际项目读写测试。
4. 若返回 HTTP 503 和 `PROJECT_DATABASE_INIT`，查看 `message`、项目中心或启动日志中的原因。目录被同名文件占用时改用正确目录；权限不足时授予当前用户读写权限；锁冲突时先停止占用同一库的实例；磁盘满时释放空间；版本过高时使用匹配或更新的 Studio。排除原因后重新启动完整服务。不要删除或重建现有数据库。

Pi 引擎需要本机 Pi SDK（可通过安装 Pi CLI 获取）。Codex 引擎使用 PATH 中的 Codex CLI；macOS 也会查找 Cindy 已安装的 Codex 运行时，可用 `JARVIS_CODEX_EXECUTABLE` 指定其他路径。供应商 API 和 ChatGPT 订阅在 Studio 中统一配置，右侧可选择 Pi / Codex，模型列表按兼容性筛选；原有 DSH 和本机 Pi 登录继续保留。切换引擎不会自动替换不兼容的模型。

环境变量示例在 `config/.env.example`，本机配置写入 `config/.env.local`。配置项与兼容规则见[配置说明](doc/CONFIGURATION.zh-CN.md)。启动日志统一放在 `logs/`，按时间戳区分每次启动。

检查命令：

```sh
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
```

可选：构建完成后，如已安装 Chrome，可运行 `node --test apps/desktop/scripts/studio-first-run.test.mjs` 检查 Studio 首次启动流程。

只读 Blender Gateway 的定向技术验收：`corepack pnpm test:blender-gateway`。包含页面桥接、HTTP 与证据恢复回归，不启动真实 Gateway，也不代表成片视觉验收。详见[自动化技术验收](doc/BLENDER_GATEWAY_ACCEPTANCE.zh-CN.md)。

## 项目结构

```text
apps/desktop/       浏览器界面与本机 Node 服务
packages/runtime/   画布、模型路由、任务、剪辑与工作流规则
packages/shared/    前后端共享类型与事件
doc/                使用说明、架构、模块说明和贡献指南
config/             构建、测试、Docker 配置及环境变量示例
logs/               按时间戳保存的运行日志（本机生成）
output/             本机交付文件，如成片和字幕
```

## 文档

- [文档索引](doc/README.md)
- [配置文件说明](doc/CONFIGURATION.zh-CN.md)
- [Pi 工具与审批边界](doc/PI_SYSTEM_TOOL_BUS.zh-CN.md)
- [网页建模与 MP4 导出](doc/VIDEO_EXPORT_MODELING_MP4.zh-CN.md)
- [LibTV CLI 本机登录与 Agent 直连](doc/LIBTV_CLI.zh-CN.md)
- [LibTV · LiblibAI 图像和视频接入](doc/LIBLIB_API.zh-CN.md)
- [Seedream 与即梦官方 API 配置](doc/SEEDREAM_JIMENG_API.zh-CN.md)
- [视频工作室数据库](doc/VIDEO_STUDIO_DATABASE.zh-CN.md)
- [贡献指南](doc/CONTRIBUTING.md)
- [Vidu API 配置](doc/VIDU_API.zh-CN.md)

## 授权

本仓库暂未指定项目级开源许可证。第三方组件保留各自的许可和版权声明，详见[第三方声明](doc/THIRD_PARTY_NOTICES.production.md)。
