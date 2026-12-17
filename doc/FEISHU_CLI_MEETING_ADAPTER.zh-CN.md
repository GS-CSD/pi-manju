# 飞书 CLI 会议适配器（历史归档，已移除）

> 用户确认不再需要此集成。当前源码已删除桌面 IPC/preload、Preview 路由、启动状态探测、CLI 安装/登录调用和 runtime 适配器。以下仅为历史设计，不是现行操作指南。普通会议与音频功能保留；未卸载用户全局 CLI、删除登录凭据或会议数据，运行中的旧服务尚需另行更新。

## 目标

`packages/runtime/src/feishuCliMeetingAdapter.ts` 用来把 `larksuite/cli` 的会议记录、会议纪要、行动项和转写结果，转换成 J.A.R.V.I.S 内部统一的会议输入。

它解决的是“会议记录/纪要接入”：

- 查询飞书会议记录。
- 读取会议纪要里的 summary、todos、transcript。
- 把 transcript 转换成 `MeetingTranscriptInput`。
- 把 CLI 安装、授权、会议不存在、JSON 输出异常等问题转换成可操作错误。

它不直接解决“实时入会语音问答”。实时入会仍然需要官方 SDK 音频通道，或者虚拟成员模式加虚拟声卡、ASR、TTS、播放回灌。

## 在整体链路中的位置

```mermaid
flowchart LR
  Feishu["飞书会议/妙记"] --> CLI["larksuite/cli"]
  CLI --> Adapter["FeishuCliMeetingAdapter"]
  Adapter --> Transcript["MeetingTranscriptInput[]"]
  Transcript --> MeetingAgent["Meeting Agent"]
  MeetingAgent --> Hermes["Hermes / Agent Router"]
  Hermes --> Memory["记忆/任务/会议复盘"]
```

实时语音链路仍然是：

```mermaid
flowchart LR
  MeetingAudio["会议音频"] --> VAD["VAD"]
  VAD --> ASR["ASR"]
  ASR --> Speaker["说话人识别"]
  Speaker --> Translation["翻译"]
  Translation --> Agent["Meeting Agent"]
  Agent --> TTS["TTS"]
  TTS --> Playback["播放回会议"]
```

## Runtime 接口

适配器通过 runner 注入 CLI 执行能力：

```ts
type FeishuCliRunner = (args: string[]) => Promise<{
  ok: boolean;
  stdout: string;
  stderr?: string;
  exitCode?: number;
}>;
```

runtime 本身不直接 `spawn` 进程。宿主或沙盒执行器负责真正执行 `lark-cli`，然后把 stdout/stderr 交给适配器解析。

## 桌面端 API

桌面端已经提供一层桥接：

- `apps/desktop/src/feishuCliDesktopBridge.ts`
- `window.jarvis.checkFeishuCliStatus(input?)`
- `window.jarvis.syncFeishuMeeting(input)`

执行路径是：

```mermaid
flowchart LR
  Renderer["renderer"] --> Preload["preload API"]
  Preload --> Main["Electron main IPC"]
  Main --> Bridge["FeishuCliDesktopBridge"]
  Bridge --> Terminal["runTerminalCommand"]
  Terminal --> CLI["lark-cli"]
  CLI --> Adapter["FeishuCliMeetingAdapter"]
```

桥接层会把 `args[]` 拼成 `lark-cli ...` 命令，并复用现有 `runTerminalCommand` 的超时、stdout/stderr 捕获和破坏性命令拦截逻辑。

## 初始化和授权

官方 `larksuite/cli` README 说明它覆盖 Calendar、Docs、Tasks、Meetings 等业务域，并提供会议记录搜索、会议纪要 summary/todos/transcript 查询能力。推荐安装与授权流程：

```bash
npx @larksuite/cli@latest install
lark-cli config init --new
lark-cli auth status
# 如果 auth status 仍提示 unauthorized，再执行：
lark-cli auth login --recommend
```

适配器的 `checkStatus()` 默认只做轻量检查。桌面端可以传入更具体的检查命令，例如：

```ts
adapter.checkStatus({
  args: ["auth", "status", "--format", "json"]
});
```

## 同步会议纪要

```ts
const adapter = createFeishuCliMeetingAdapter({
  runner: args => desktopExecutor.run("lark-cli", args)
});

const result = await adapter.syncMeeting({
  meetingId: "vc_xxx",
  sessionId: "meeting_session_xxx",
  args: ["lark-vc", "meeting", "get", "--meeting-id", "vc_xxx", "--format", "json"]
});
```

`args` 可以按本机实际 `lark-cli <service> --help` 输出调整。适配器只要求最终 stdout 能返回 JSON，字段可以是常见结构：

- `transcripts`、`transcriptItems`、`utterances`、`messages`、`sentences`
- `summary`、`minutes_summary`
- `todos`、`tasks`、`action_items`
- `speaker_id`、`speaker_name`、`user_id`、`user_name`
- `timestamp_ms`、`start_time_ms`

## 错误分类

适配器会把 CLI 失败转换成统一错误：

| code | 含义 | 是否重试 | 下一步 |
| --- | --- | --- | --- |
| `cli_unavailable` | 未安装或执行器找不到 CLI | 否 | 安装 `@larksuite/cli`，并确认桌面执行器 PATH |
| `auth_required` | 未初始化、未登录或缺少授权 | 否 | 优先执行 `lark-cli config init --new` 并打开验证 URL；若仍 unauthorized，再执行 `lark-cli auth login` 并授予会议/妙记权限 |
| `meeting_not_found` | 找不到会议记录 | 否 | 检查会议 ID，或等待会议纪要生成 |
| `invalid_json` | CLI 输出不是可解析 JSON | 否 | 使用 `--format json` 或传入正确查询参数 |
| `cli_failed` | 其他 CLI 失败 | 是 | 稍后重试，或手动运行同一命令检查输出 |

## 边界

- CLI 接入偏向异步记录，不保证实时音频。
- 会议内容写入长期记忆前必须经过权限中心或用户确认。
- 同一条 transcript 应该用 `transcriptId` 去重，避免重复同步导致重复响应。
- 会议中实时问答不能依赖会议纪要生成速度；应走音频管线。
- 如果只返回 todos，不应该被误判为 transcript。

## 下一步

1. 在桌面端增加 `lark-cli` 执行 runner，统一走权限审批中心。
2. 在会议面板增加“同步飞书纪要”入口，展示 summary、todos、transcript 和错误状态。
3. 把同步结果接入长期任务队列，让会议结束后自动生成复盘、行动项和可确认记忆。
4. 对实时飞书会议，继续走 `MeetingAudioPipeline`，由虚拟成员或官方 SDK 提供音频输入输出。
