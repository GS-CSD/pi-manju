# 配置文件

项目可维护的构建、测试和部署配置集中在 `config/`。

| 位置 | 用途 |
| --- | --- |
| `config/typescript/base.json` | 各工作区共用的 TypeScript 编译规则 |
| `config/vitest.config.ts` | Node 与浏览器测试环境、测试文件范围 |
| `config/docker/Dockerfile` | 生产镜像构建 |
| `config/docker/compose.yaml` | 服务、端口、持久化目录和运行限制 |
| `config/.env.example` | 可提交的环境变量示例 |
| `config/.env.local` | 本机环境变量，Git 和 Docker 构建忽略 |

## 本机运行

在项目根目录复制示例，再填写需要的配置：

```sh
cp config/.env.example config/.env.local
```

PowerShell：

```powershell
Copy-Item config/.env.example config/.env.local
```

Node 服务优先保留已导出的环境变量，再按顺序读取项目根目录下的 `config/.env.local`、`config/.env`、旧 `.env.local` 和旧 `.env`；应用目录中的旧环境文件作为补充。旧配置仍可读取，迁移时将相同字段集中到 `config/.env.local` 即可。模型和账户继续通过设置界面配置并保存在宿主数据目录。

修改环境变量文件后重新启动服务，使新值生效。

## 画布并发生成

工作流调度器在整个服务和每个流程内最多同时处理 4 个节点。每个供应商连接默认最多 2 个，设置 `JARVIS_STUDIO_CONNECTION_CONCURRENCY` 可改为 1 至 4 的整数。若账号仅支持串行，可将它设为 1。Codex 图片共用最多 2 个原生工作位。多个连接可能共用同一平台账号，实际额度以平台为准。

只有已批准且依赖齐全的节点会同时运行。连续生图和尾帧接续仍需等待上一镜，汇合节点等待所有必要输入。停止流程会阻止后续调度，平台已接收的请求可能继续执行及计费。

## Docker

安装和停止仍使用主页中的脚本，它们会自动选择新配置。直接使用 Compose 时，从项目根目录运行：

```sh
docker compose --project-directory . -f config/docker/compose.yaml config
docker compose --project-directory . -f config/docker/compose.yaml ps
```

为 Compose 设置端口等变量，可在运行安装脚本前导出变量；直接执行 Compose 时也可添加 `--env-file config/.env.local`。`--project-directory .` 保证构建上下文与 `data/`、`logs/`、`.secrets/` 挂载仍使用项目根目录。

## 保留的发现入口

根目录 `package.json`、`pnpm-workspace.yaml`、锁文件、`.nvmrc`、Git 与编辑器配置保留在工具默认查找的位置。各包的 `package.json`、`tsconfig.json`留在对应模块；TypeScript 入口统一继承 `config/typescript/base.json`。

`README.md` 和 `AGENTS.md` 是根目录导航入口，其他维护文档统一进入 `doc/`。任务规格沿用 `.scratch/`，安装 Skill 沿用 `.agents/skills/` 的自动发现路径。

## Studio 的 GPT 连接

打开「项目操作 → 模型与中转配置 → 添加供应商」。搜索 OpenAI 可以配置 GPT API，搜索 ChatGPT 可以连接订阅。

- **ChatGPT 订阅**：点击「使用 ChatGPT 登录」，在弹出的面板中打开 OpenAI 授权页面并输入一次性代码。完成授权后，在右侧 Agent 选择「ChatGPT 订阅」下的模型。Studio 通过 Pi SDK 的 OpenAI Codex OAuth 适配器分别维护本机各订阅连接的授权，可以在连接详情中断开。设备授权需要在运行宿主的设备和账号上可用。
- **OpenAI API**：填写连接名和 API Key。选择读取目录时，首次保存后尝试发现模型；也可以手动填写模型 ID。自动发现的模型在「当前连接的模型能力」中确认文本能力后可在 Agent 中选择。官方 Agent 默认使用 Responses。
- **OpenAI-compatible 文本**：填写兼容服务的 HTTPS 地址和独立凭据，选择右侧 Agent 使用的 Chat Completions 或 Responses 协议。模型选择器按连接分组，即使两个服务使用相同模型 ID 也能分别选择。普通文本节点仍使用渠道清单中定义的文本操作。

在详情页使用「更多操作」可添加同类型连接或删除当前连接。订阅的用量与 API 账单分别由服务商管理。

### ChatGPT 多账号和账号池

「模型与中转配置 → ChatGPT 订阅」可以添加、命名和单独授权多个账号。已有订阅保留原连接 ID 和授权文件。选择账号后可以断开该账号，断开后可以移除其配置。创建或改名都不触发登录。

勾选「加入 ChatGPT 账号池」后，该账号可与其他自愿加入且已授权的账号共同提供模型。右侧 Agent 选择具体账号时，请求始终绑定该账号；选择「ChatGPT 账号池」时，宿主根据项目、模型及可用成员的稳定哈希选取一个实际账号。账号名称和目录顺序变化不影响分配，不同实际账号分别保存会话。池路由的执行回执包含 subscriptionAccountId。当前分配不读取订阅余额，也不在模型调用失败后自动重试另一账号。

打开 ChatGPT 订阅账号页时，「本机 Codex」调用宿主 PATH 中的 `codex login status`，识别当前 CLI 配置的 ChatGPT 登录、API Key 或退出状态。回到窗口和页面可见期间每隔 30 秒会重新检查；读取失败会提示并标出上次结果。本机状态只供识别，Studio 的账号授权和池成员由用户管理。

**复用本机 Codex 登录**：在订阅页的「本机 Codex」区域点「连接已有登录」，核对账号标识后点击「确认连接此账号」。确认两分钟内有效。新连接默认独立，可在右侧 Agent 按名称选择，也可手动加入账号池。Studio 保存用户和工作区的组合指纹，仅在调用时读取仍有效且匹配的文件型 Codex 授权。授权续期由 Codex 自身处理。仅系统钥匙串保存、授权即将到期或无法核实工作区时，请先在 Codex 更新登录，或改用 Studio 独立登录。断开会保留本机登录；再次使用需要重新确认。

右侧对话模型列表打开时会重新读取宿主目录。若现有「模型配置」已保存 GPT 模型、HTTPS API 地址和密钥，该型号会显示在「GPT · 模型配置」下，直接沿用原 API 连接。默认桌面配置兼容旧版应用目录中的配置文件，独立数据目录仅使用自身配置。ChatGPT 订阅授权是单独的接入方式。添加供应商窗口右上角的「没找到？添加自定义」可直接配置服务地址、密钥、模型 ID 和 Agent 协议。
