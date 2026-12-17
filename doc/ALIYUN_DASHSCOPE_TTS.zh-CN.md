# 阿里云 DashScope TTS 接入

J.A.R.V.I.S 的 TTS provider 已支持阿里云 DashScope / CosyVoice。桌面端和预览网关启动时会自动加载项目根目录的 `.env.local` 和 `.env`，系统环境变量优先级最高，本地 env 文件不会覆盖已经存在的系统变量。

## 本地配置

把真实 key 放在项目根目录的 `.env.local`：

```dotenv
DASHSCOPE_API_KEY=你的 DashScope API Key
JARVIS_TTS_MODEL=cosyvoice-v3-flash
JARVIS_TTS_VOICE=longanyang
JARVIS_TTS_SAMPLE_RATE=24000
```

也兼容这些 key 名称：

- `DASHSCOPE_API_KEY`
- `ALIYUN_DASHSCOPE_API_KEY`
- `ALIBABA_CLOUD_API_KEY`
- `JARVIS_TTS_API_KEY`

优先级是：前端表单传入的 `apiKey` > 阿里云专属环境变量 > 通用 `JARVIS_TTS_API_KEY`。

## 前端使用

在语音面板中：

1. 语音引擎选择“云端/中转 TTS”。
2. TTS 厂商选择“阿里云”。
3. 模型默认使用 `cosyvoice-v3-flash`。
4. 音色默认使用 `longanyang`。
5. 如果已经在 `.env.local` 配置了 `DASHSCOPE_API_KEY`，前端 API Key 可以留空。

## 安全边界

- 不要把真实 key 写入源码、文档、测试或提交记录。
- `.env.local` 已被 `.gitignore` 忽略。
- 如果 key 曾经出现在聊天、日志或截图里，建议在阿里云控制台轮换一次。
