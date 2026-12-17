# J.A.R.V.I.S 会议音频流水线

## 目标

会议能力不直接写死在腾讯会议或飞书会议里，而是拆成两层：

- 平台适配器：负责入会、拿到音频、把音频播放回会议。
- 音频流水线：负责 VAD、ASR、音色识别、翻译、会议 Agent 决策、TTS 和回声抑制。

这样后续接腾讯会议、飞书会议、Zoom、本地虚拟声卡或官方 SDK 时，都能复用同一套会议智能体逻辑。

## 运行链路

```mermaid
flowchart LR
  Adapter["会议平台适配器"] --> Frame["MeetingAudioFrame"]
  Frame --> Capture["capture"]
  Capture --> VAD["vad"]
  VAD --> ASR["asr"]
  ASR --> Speaker["speaker"]
  Speaker --> Translation["translation"]
  Translation --> Agent["agent"]
  Agent --> Responder["Hermes / Agent Router"]
  Responder --> TTS["tts"]
  TTS --> Playback["playback"]
  Playback --> Adapter
```

## 核心模块

`packages/runtime/src/meetingAudioPipeline.ts` 提供 `createMeetingAudioPipeline`。

它只依赖注入的适配器，不直接依赖 Electron、浏览器、腾讯会议或飞书会议 SDK。

主要输入是：

- `MeetingAudioFrame`：一段会议音频帧，包含 `bridgeId`、`sessionId`、`audio`、`capturedAtMs`。
- `vad.detect`：判断是否有人声。
- `asr.transcribe`：把音频转写成文字。
- `speaker.identify`：识别说话人和置信度。
- `translator.translate`：可选，把会议文字转成目标语言。
- `responder.respond`：调用 Hermes / Agent Router 生成回答。
- `tts.synthesize`：合成 Jarvis 的声音。
- `playback.play`：播放到 SDK 音频通道或虚拟麦克风。

## 音色识别策略

说话人识别结果包含：

```ts
{
  speakerId?: string;
  speakerName?: string;
  confidence?: number;
  unknown?: boolean;
}
```

当 `confidence` 低于 `minSpeakerConfidence` 时，系统不会强行绑定身份，而是标记为 `Unknown speaker`。这可以避免把错误的人名写进会议上下文、记忆或行动项。

优先级建议：

1. 官方 SDK 提供的 `speakerId/speakerName`。
2. 声纹识别模型输出的 speaker embedding。
3. 无法确认时使用 `unknown`。

## 防循环策略

Jarvis 播放 TTS 后，会设置 `selfPlaybackWindowMs` 回声抑制窗口。

在窗口内再次捕获到的音频会直接返回：

```ts
{
  status: "ignored",
  reason: "playback_suppressed"
}
```

这一步发生在 VAD/ASR 之前，避免 Jarvis 听到自己的声音后再次触发回答。

同时 `meetingAgent.ts` 仍保留 `self_audio` 判断：如果平台或声纹识别确认说话人就是 `jarvisParticipantId`，也不会回答。

## 下一步接入点

腾讯会议/飞书会议适配器只需要做三件事：

1. 入会并拿到会议音频。
2. 把音频切成 `MeetingAudioFrame` 喂给 `pipeline.processFrame`。
3. 把 `playback.play` 里的音频写回官方 SDK 音频通道或虚拟麦克风。

ASR、TTS、翻译、音色识别都作为 provider 注入，不和会议平台绑定。

## 已落地的 ASR Provider

`packages/runtime/src/meetingAsrProvider.ts` 提供 `createMeetingAsrProvider`，目前支持两种方式：

- `openai`：OpenAI-compatible `/audio/transcriptions`，适合 Whisper、兼容中转站、本地兼容网关。
- `custom`：自定义 ASR 网关，同样使用 multipart 上传音频，并额外携带 `sessionId`、`bridgeId`、`capturedAtMs`。

返回会统一成：

```ts
{
  text: string;
  final: boolean;
  language?: string;
  confidence?: number;
}
```

可用环境变量：

- `JARVIS_ASR_ENDPOINT`
- `JARVIS_ASR_BASE_URL`
- `JARVIS_ASR_API_KEY`
- `JARVIS_ASR_MODEL`
- `JARVIS_ASR_LANGUAGE`
- `JARVIS_ASR_FILENAME`
- `JARVIS_ASR_MIME_TYPE`

## 已落地的翻译 Provider

`packages/runtime/src/meetingTranslationProvider.ts` 提供 `createMeetingTranslationProvider`，目前支持两种方式：

- `openai`：OpenAI-compatible `/chat/completions`，用模型把会议转写翻译成目标语言。
- `custom`：自定义翻译网关，使用 JSON 请求，适合企业内部机器翻译或术语库服务。

输入来自 ASR 后的 `MeetingPipelineTranscript`：

```ts
{
  id: string;
  text: string;
  rawText: string;
  final: boolean;
  language?: string;
}
```

输出统一成：

```ts
{
  text: string;
  sourceLanguage?: string;
  targetLanguage: string;
}
```

当文本为空，或 `transcript.language` 已经等于目标语言时，翻译 provider 不会发起网络请求。

可用环境变量：

- `JARVIS_TRANSLATION_ENDPOINT`
- `JARVIS_TRANSLATION_BASE_URL`
- `JARVIS_TRANSLATION_API_KEY`
- `JARVIS_TRANSLATION_MODEL`
- `JARVIS_TRANSLATION_SYSTEM_PROMPT`
