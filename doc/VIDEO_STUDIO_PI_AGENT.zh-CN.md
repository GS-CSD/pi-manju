# Video Studio · Pi Agent

> 本文记载首版适配。后续已增加真实宿主工具总线与项目隔离持久会话，当前状态与未完成项见 [Pi 系统工具总线](PI_SYSTEM_TOOL_BUS.zh-CN.md)；以下“三工具/内存会话”描述属于初版，不代表当前全量接入已完成。

右侧聊天面板现在通过真实 `@earendil-works/pi-coding-agent` SDK 运行，不是改名，也不是将请求继续送给旧 `askAi`。Electron IPC 和完整本机预览 API 都支持。

## 使用

1. 本机安装 Pi 与 Node 24.9+；在终端 `pi` → `/login` 配置文本模型。DeepSeek 模式由内置 DSH 处理。
2. 打开 Studio，面板显示 **Pi Agent**。底部选择的是 **Pi 文本对话模型**，与画布的图像/视频模型目录分开。
3. 直接发送「查看节点」，或询问当前项目、节点状态与连接。点击面板齿轮刷新 Pi 登录/模型状态。
4. 明确要求修改画布时，Pi 提交方案；用户点击「应用方案」之前不修改项目，更不会自动执行生成。

复用 Pi 的 `auth.json`、`models.json` 和自有默认模型解析器。启动模型读取 Pi 全局默认；UI 下拉选择仅作用于当前界面会话，不写回 Pi 全局设置。当前界面最近 12 条用户/助手消息（每条最多 2000 字符）作为未受信上下文传入，未新增磁盘聊天记录。项目与任务仍由原 SQLite/任务系统保存。

文本模型调用可能消耗订阅额度或计费；「停止」不能保证免除已发出请求的费用。没有 Pi 登录/可用模型时显示配置指引，不偷偷回退旧模型接口。没有 Pi bridge 的旧嵌入模式仍使用原接口并保留 JARVIS Agent 标签。

## 接入与权限

- 独立 Node worker + `createAgentSession`、`ModelRuntime`、内存 session/settings。
- 只提供 `studio_project_overview`、`studio_list_nodes`、`studio_get_node`：读取提交时的画布快照，不读素材文件、不查询外部任务、不发起生成。
- 禁用全部内置 coding 工具；不发现/加载全局或项目扩展、技能、AGENTS、提示模板、主题或包。工具集合启动时严格核对。
- 工具输出上限 40 KB / 1500 行，并声明截断；分页最多 100 节点。最多 8 次工具执行、6 个 agent turn、2 个并发 worker，聊天总 worker 超时 120 秒。
- 关闭自动重试、压缩与缓存预热；不进行额外总结/预热模型调用。
- Proposal 在后端和前端验证，绑定原 `baseRevision` 与 `sourceRequest`。「查看节点」等明确只读查询不允许返回修改方案。
- 子进程不使用 shell；请求/项目不进入命令行；只转发限定系统、代理与常见文本 provider 环境变量，不转发任意环境或 GitLab Token。
- provider 异常原文/堆栈/标准错误不返回页面。预览沿用同源 Host/Origin/自定义请求头/操作白名单；Electron Pi IPC 仅允许可信主页面。

这不是 OS 沙箱或多租户权限边界：安装的 Pi SDK 和用户 Pi 认证配置属于可信软件。用户已有 `!command` 认证解析器仍可读取自己的钥匙串/执行认证辅助命令；模型不能触发任意 Shell 工具。不会将 Pi 凭据复制到项目数据库。工具只有元数据，不能确认媒体文件存在、远程链接有效、画面质量或版权。

## 安装路径

自动发现 PATH 中的 Pi 与 Pi 托管 Node 安装；也支持服务启动环境变量：

- `JARVIS_PI_SDK_PATH`：Pi `dist/index.js` 的本机路径。
- `JARVIS_PI_EXECUTABLE`：已安装 Pi CLI 路径，用于定位 SDK。
- `JARVIS_PI_NODE_EXECUTABLE`：Pi SDK 使用的 Node 可执行文件路径；整个项目建议使用 Node 24.9+。

## DeepSeek 模式与 DSH

选择 DeepSeek 对话模型时，Studio 使用官方 DeepSeek Harness（DSH）的 Agent Loop、Session、Native Tool Executor 和 DeepSeek API 适配器；其他模型继续使用 Pi SDK。模型选择器和聊天栏显示当前框架。

依赖随项目安装，版本固定为 `0.2.2-rc.1`，无需单独安装或启动 dsh CLI。Node.js 要求 24.9+，Docker 镜像已使用 Node 24。Pi SDK 继续提供现有模型目录与凭据解析，DeepSeek Key 只在隔离 worker 的内存环境快照中交给官方适配器，不复制到 DSH 全局配置或项目文件。

两个引擎共用 Studio 工具白名单、私有 IPC、用户审批、草案校验修正和画布审阅。DSH 仅注册传入的 Studio 工具和受限 Skill 读取器，不加载默认 CLI profile、Shell、全局插件、自我学习或遥测。建模使用原 `studio-modeling` Skill 及其 Markdown 引用。

DSH 原生会话保存在对应项目的隔离会话目录 `dsh/` 下，使用官方 JSONL 持久化后端；切换 DeepSeek 模型时沿用该项目会话并显式更新模型。跨引擎切换时携带界面已有的最近对话作为上下文。DSH 错误不会回退 Pi；凭据、网络和 Node 版本错误会给出明确提示。

DSH 思考级别为关闭、低、高、最大、自动。旧的极简映射为低，中映射为高，很高映射为最大，实际请求和结果返回使用映射后的级别。
- `PI_CODING_AGENT_DIR`：Pi 配置目录，默认 `~/.pi/agent`。

Agent 代码按引擎和职责组织：Pi 主机编排位于 `apps/desktop/src/agent/pi/`，DSH 隔离运行时位于 `apps/desktop/scripts/agent/dsh/`，共享的 Agent 核心位于 `apps/desktop/src/agent/core/`。构建会将它们复制到 `apps/desktop/dist/agents/{pi,dsh,shared}/`，不捆绑全球 Pi 包。打包分发仍需实际验证外部 Node/Pi 安装检测、平台权限、登录及升级兼容性。

## 本机验证

验证了已安装 Pi SDK **0.86.1（MIT）**，其默认解析器选择 `openai-codex / gpt-5.5`，9 个已配置文本模型可选。真实「查看节点」请求调用了 1 个只读工具，回答当前剧集画布有 **78 个节点**；请求前后项目数据库版本和任务统计均未变化（52 succeeded、9 failed、4 paused）。这是一次真实文本模型验证，不是付费视频生成或成片验收。

相关测试覆盖 Pi 路由、问候、禁止回退、迟到回复取消、协议 Unicode 分隔符、错误脱敏、方案校验、启动前取消，以及历史/数据库回归。详见 `.scratch/pi-studio-agent/spec.md`。
