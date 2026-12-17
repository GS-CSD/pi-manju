# J.A.R.V.I.S 会议成员智能体架构

## 目标

让 J.A.R.V.I.S 能以一个明确可见的 AI 成员加入腾讯会议、飞书会议或其他会议房间，在被呼叫时进行语音问答、资料检索、会议纪要和任务编排。

这个能力不应设计成隐形录音插件，而应设计成一个合规的“会议成员”：

- 以独立账号或官方机器人身份入会。
- 显示名称包含 AI 身份，例如 `Jarvis AI Assistant`。
- 默认只在被唤醒或被主持人授权时回答。
- 会议内容进入长期记忆前需要用户确认或企业策略审批。

## 两种接入路径

### 官方 SDK / API 模式

用于腾讯会议、飞书会议开放平台提供足够能力的场景。

能力边界：

- 会议创建、入会链接、参会人管理、会议事件、录制状态可以通过开放 API 或 Webhook 接入。
- 实时音频输入/输出需要平台 SDK 或企业权限支持，不能假设普通 REST API 一定能拿到实时音频流。
- 优先用于企业部署，因为权限、审计和稳定性更强。

### 虚拟成员模式

用于官方实时音频能力不可用或接入权限不足的场景。

实现方式：

- 给 Jarvis 准备一个真实会议账号。
- 由桌面执行器打开腾讯会议或飞书会议客户端入会。
- 用虚拟声卡采集会议扬声器音频。
- 用虚拟麦克风把 Jarvis 的 TTS 输出送回会议。
- 通过屏幕视觉或客户端自动化识别会议状态。

优点是通用，缺点是依赖客户端 UI、虚拟音频设备和本地权限。

## 运行时链路

```mermaid
flowchart LR
  Meeting["腾讯会议 / 飞书会议"] --> AudioIn["音频输入"]
  AudioIn --> VAD["VAD 端点检测"]
  VAD --> ASR["流式 ASR"]
  ASR --> Turn["会议轮次管理"]
  Turn --> Agent["Meeting Agent"]
  Agent --> Policy["授权与合规策略"]
  Agent --> Tools["搜索 / 文件 / 记忆 / 工作流"]
  Agent --> LLM["大模型"]
  LLM --> TTS["流式 TTS"]
  TTS --> AudioOut["SDK 音频 / 虚拟麦克风"]
  AudioOut --> Meeting
  Agent --> Snapshot["会话快照"]
```

## 当前已落地的核心模块

`packages/runtime/src/meetingAgent.ts` 提供会议智能体的核心状态机：

- `createSession`：创建腾讯会议、飞书会议或虚拟成员会话。
- `updateSession`：更新会话状态、授权状态、音频桥接方式。
- `ingestTranscript`：接收 ASR 转写，判断是否需要回答。
- `snapshot`：持久化会议会话和决策记录。

当前判断逻辑：

- 未授权时不回答，返回 `consent_required`。
- 授权被拒绝时不回答，返回 `consent_denied`。
- 非最终转写不回答，返回 `partial_transcript`。
- Jarvis 自己发出的音频不回答，返回 `self_audio`。
- 没有唤醒词或 `@Jarvis` 不回答，返回 `not_addressed`。
- 冷却时间内不回答，返回 `cooldown`，用于防止多 agent 或 TTS 回声循环触发。
- 命中唤醒词后生成 `MeetingResponseRequest`，交给后续 LLM 和 TTS 流水线。

默认唤醒词：

- `Jarvis`
- `J.A.R.V.I.S`
- `贾维斯`
- `小贾`

## 与现有 Jarvis 系统的关系

会议智能体不是独立聊天机器人，而是 Jarvis 的一个入口。

推荐调度关系：

```mermaid
flowchart TD
  Transcript["会议转写"] --> MeetingAgent["Meeting Agent"]
  MeetingAgent --> Router["Hermes / Agent Router"]
  Router --> Research["Research Agent"]
  Router --> File["Desktop/File Agent"]
  Router --> Memory["Memory Agent"]
  Router --> Media["Media Workflow Agent"]
  Router --> Verifier["Verifier Agent"]
  Verifier --> Answer["可发言回答"]
  Answer --> TTS["TTS"]
```

Meeting Agent 只负责会议上下文、唤醒、授权、轮次、防循环；真正的解题、检索、文件操作、视频工作流编排仍然交给现有 agent 调度系统。

## 后续实现清单

1. 增加桌面端会议面板，显示会议会话、授权状态、最近转写、回答决策和 TTS 状态。
2. 增加虚拟声卡配置检测，提示用户选择输入和输出设备。
3. 增加腾讯会议适配器，支持入会链接、会议事件、会议状态同步。
4. 增加飞书会议适配器，支持 VC API、会议事件和录制状态同步。
5. 接入流式 ASR，输出 `MeetingTranscriptInput`。
6. 接入流式 TTS，把 `MeetingResponseRequest` 的回答播放到 SDK 音频或虚拟麦克风。
7. 接入权限中心，会议内容写入记忆、调用本地文件、执行桌面操作前必须审批。
8. 增加会议纪要和行动项工作流，把会中信息转为任务、记忆和复盘报告。

## 安全边界

- 不能隐形入会。
- 不能绕过会议平台的录音、机器人和隐私规则。
- 不能在未授权时自动记录或上传会议内容。
- 不能让 TTS 输出再次触发 ASR 形成循环。
- 不能让普通参会者绕过主持人策略命令 Jarvis 执行高风险工具。

