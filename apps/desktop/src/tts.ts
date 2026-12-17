export type VoicePackageId = "system" | "steward" | "assistant" | "classic";

export type TtsProviderId =
  | "openai"
  | "custom"
  | "azure"
  | "aliyun"
  | "tencent"
  | "volcengine"
  | "minimax"
  | "elevenlabs";

export type TtsAudioFormat = "mp3" | "wav" | "pcm" | "opus";

export type SynthesizeSpeechRequest = {
  text: string;
  locale: "zh" | "en";
  packageId: VoicePackageId;
  rate: number;
  pitch: number;
  provider?: TtsProviderId;
  endpoint?: string;
  baseUrl?: string;
  apiKey?: string;
  appId?: string;
  model?: string;
  voice?: string;
  format?: TtsAudioFormat;
  sampleRate?: number;
};

export type SynthesizeSpeechResponse = {
  ok: boolean;
  audioDataUrl?: string;
  audioUrl?: string;
  error?: string;
};

export type SynthesizeSpeechOptions = {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

type NormalizedSynthesizeSpeechRequest = Required<
  Pick<SynthesizeSpeechRequest, "text" | "locale" | "packageId" | "rate" | "pitch" | "provider">
> &
  Omit<SynthesizeSpeechRequest, "text" | "locale" | "packageId" | "rate" | "pitch" | "provider">;

const DEFAULT_OPENAI_TTS_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_OPENAI_TTS_MODEL = "gpt-4o-mini-tts";
const DEFAULT_OPENAI_TTS_VOICE = "alloy";
const DEFAULT_TTS_PROVIDER: TtsProviderId = "aliyun";
const DEFAULT_ALIYUN_TTS_ENDPOINT = "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer";
const DEFAULT_ALIYUN_TTS_MODEL = "cosyvoice-v3-flash";
const DEFAULT_ALIYUN_TTS_VOICE = "longanyang";
const DEFAULT_ALIYUN_SAMPLE_RATE = 24000;
const DEFAULT_MINIMAX_TTS_ENDPOINT = "https://api.minimax.io/v1/t2a_v2";
const DEFAULT_MINIMAX_TTS_MODEL = "speech-2.8-turbo";
const DEFAULT_MINIMAX_TTS_VOICE = "Wise_Woman";
const DEFAULT_MINIMAX_SAMPLE_RATE = 32000;
const DEFAULT_VOLCENGINE_TTS_ENDPOINT = "https://openspeech.bytedance.com/api/v1/tts";
const DEFAULT_VOLCENGINE_TTS_CLUSTER = "volcano_tts";
const DEFAULT_VOLCENGINE_TTS_VOICE = "BV700_streaming";
const DEFAULT_VOLCENGINE_SAMPLE_RATE = 24000;

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  return values.find(value => typeof value === "string" && value.trim())?.trim();
}

function numberFromUnknown(value: unknown, fallback: number): number {
  const numericValue = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(numericValue) ? numericValue : fallback;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function mimeTypeForAudioFormat(format?: string): string {
  switch (format) {
    case "wav":
      return "audio/wav";
    case "pcm":
      return "audio/L16";
    case "opus":
    case "ogg_opus":
      return "audio/ogg";
    case "mp3":
    default:
      return "audio/mpeg";
  }
}

function base64AudioDataUrl(value: string, format?: string): string {
  return value.startsWith("data:") ? value : `data:${mimeTypeForAudioFormat(format)};base64,${value}`;
}

function hexAudioDataUrl(value: string, format?: string): string {
  return base64AudioDataUrl(Buffer.from(value, "hex").toString("base64"), format);
}

function minimaxPitchFromRatio(pitch: number): number {
  return Math.max(-12, Math.min(12, Math.round((pitch - 1) * 12)));
}

function minimaxAudioFormat(format: TtsAudioFormat): "mp3" | "wav" | "pcm" {
  return format === "wav" || format === "pcm" ? format : "mp3";
}

function volcengineAudioEncoding(format: TtsAudioFormat): "mp3" | "wav" | "pcm" | "ogg_opus" {
  return format === "opus" ? "ogg_opus" : format;
}

function createRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `jarvis_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function normalizeSynthesizeSpeechRequest(
  value: unknown,
  options: Pick<SynthesizeSpeechOptions, "env"> = {}
): NormalizedSynthesizeSpeechRequest {
  const source = value && typeof value === "object" ? (value as Partial<SynthesizeSpeechRequest>) : {};
  const providerCandidate = firstNonEmpty(source.provider, options.env?.JARVIS_TTS_PROVIDER);
  const provider: TtsProviderId =
    providerCandidate === "openai" ||
    providerCandidate === "custom" ||
    providerCandidate === "azure" ||
    providerCandidate === "aliyun" ||
    providerCandidate === "tencent" ||
    providerCandidate === "volcengine" ||
    providerCandidate === "minimax" ||
    providerCandidate === "elevenlabs"
      ? providerCandidate
      : DEFAULT_TTS_PROVIDER;

  const defaultSampleRate = provider === "minimax" ? DEFAULT_MINIMAX_SAMPLE_RATE : DEFAULT_ALIYUN_SAMPLE_RATE;

  return {
    text: typeof source.text === "string" ? source.text : "",
    locale: source.locale === "en" ? "en" : "zh",
    packageId:
      source.packageId === "steward" || source.packageId === "assistant" || source.packageId === "classic"
        ? source.packageId
        : "system",
    rate: typeof source.rate === "number" && Number.isFinite(source.rate) ? source.rate : 1,
    pitch: typeof source.pitch === "number" && Number.isFinite(source.pitch) ? source.pitch : 1,
    provider,
    endpoint:
      typeof source.endpoint === "string" && source.endpoint.trim()
        ? source.endpoint.trim()
        : undefined,
    baseUrl: firstNonEmpty(source.baseUrl, options.env?.JARVIS_TTS_BASE_URL),
    apiKey: firstNonEmpty(
      source.apiKey,
      provider === "aliyun" ? options.env?.DASHSCOPE_API_KEY : undefined,
      provider === "aliyun" ? options.env?.ALIYUN_DASHSCOPE_API_KEY : undefined,
      provider === "aliyun" ? options.env?.ALIBABA_CLOUD_API_KEY : undefined,
      options.env?.JARVIS_TTS_API_KEY
    ),
    appId: firstNonEmpty(source.appId, options.env?.JARVIS_TTS_APP_ID),
    model: firstNonEmpty(source.model, options.env?.JARVIS_TTS_MODEL),
    voice: firstNonEmpty(source.voice, options.env?.JARVIS_TTS_VOICE),
    format:
      source.format === "wav" || source.format === "pcm" || source.format === "opus" || source.format === "mp3"
        ? source.format
        : "mp3",
    sampleRate: Math.max(8000, Math.floor(numberFromUnknown(source.sampleRate, defaultSampleRate)))
  };
}

function openAiSpeechUrl(request: NormalizedSynthesizeSpeechRequest): string {
  const baseUrl = trimTrailingSlash(
    firstNonEmpty(request.baseUrl, request.endpoint, DEFAULT_OPENAI_TTS_BASE_URL) ?? DEFAULT_OPENAI_TTS_BASE_URL
  );
  return baseUrl.endsWith("/audio/speech") ? baseUrl : `${baseUrl}/audio/speech`;
}

function customSpeechUrl(request: NormalizedSynthesizeSpeechRequest): string | undefined {
  return firstNonEmpty(request.endpoint, request.baseUrl);
}

function recordFromUnknown(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

async function responseToSpeechResult(response: Response, audioFormatHint?: string): Promise<SynthesizeSpeechResponse> {
  if (!response.ok) {
    return {
      ok: false,
      error: await response.text().catch(() => response.statusText)
    };
  }

  const contentType = response.headers.get("content-type") ?? "audio/wav";
  if (contentType.toLowerCase().includes("application/json")) {
    const parsed = (await response.json()) as Partial<SynthesizeSpeechResponse> & Record<string, unknown>;
    const baseResp = recordFromUnknown(parsed.base_resp);
    const baseRespStatusCode = baseResp?.status_code;
    const baseRespStatusMessage = typeof baseResp?.status_msg === "string" ? baseResp.status_msg : undefined;
    if (typeof baseRespStatusCode === "number" && baseRespStatusCode !== 0) {
      return {
        ok: false,
        error:
          baseRespStatusMessage ??
          (typeof parsed.error === "string" ? parsed.error : `TTS provider returned status ${baseRespStatusCode}.`)
      };
    }

    if (typeof parsed.code === "number" && parsed.code !== 0 && parsed.code !== 3000) {
      return {
        ok: false,
        error:
          typeof parsed.message === "string"
            ? parsed.message
            : typeof parsed.error === "string"
              ? parsed.error
              : `TTS provider returned code ${parsed.code}.`
      };
    }

    const output = recordFromUnknown(parsed.output);
    const outputAudio = recordFromUnknown(output?.audio);
    const data = recordFromUnknown(parsed.data);
    const extraInfo = recordFromUnknown(parsed.extra_info);
    const audioFormat =
      typeof extraInfo?.audio_format === "string" ? extraInfo.audio_format : audioFormatHint ?? undefined;
    const audioDataUrl = typeof parsed.audioDataUrl === "string" ? parsed.audioDataUrl : undefined;
    const audioUrl =
      typeof parsed.audioUrl === "string"
        ? parsed.audioUrl
        : typeof outputAudio?.url === "string"
          ? outputAudio.url
          : undefined;
    const outputAudioData = typeof outputAudio?.data === "string" ? outputAudio.data : undefined;
    const minimaxHexAudio = typeof data?.audio === "string" ? data.audio : undefined;
    const topLevelBase64Audio = typeof parsed.data === "string" ? parsed.data : undefined;
    const error = typeof parsed.error === "string" ? parsed.error : undefined;

    return {
      ok: parsed.ok !== false,
      ...(audioDataUrl
        ? { audioDataUrl }
        : outputAudioData
          ? { audioDataUrl: base64AudioDataUrl(outputAudioData, audioFormat) }
          : minimaxHexAudio
            ? { audioDataUrl: hexAudioDataUrl(minimaxHexAudio, audioFormat) }
            : topLevelBase64Audio
              ? { audioDataUrl: base64AudioDataUrl(topLevelBase64Audio, audioFormat) }
              : {}),
      ...(audioUrl ? { audioUrl } : {}),
      ...(error ? { error } : {})
    };
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  return {
    ok: true,
    audioDataUrl: `data:${contentType};base64,${buffer.toString("base64")}`
  };
}

async function synthesizeOpenAiCompatibleTts(
  request: NormalizedSynthesizeSpeechRequest,
  fetchImpl: typeof fetch
): Promise<SynthesizeSpeechResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };
  if (request.apiKey) {
    headers.Authorization = `Bearer ${request.apiKey}`;
  }

  const response = await fetchImpl(openAiSpeechUrl(request), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: request.model || DEFAULT_OPENAI_TTS_MODEL,
      voice: request.voice || DEFAULT_OPENAI_TTS_VOICE,
      input: request.text,
      response_format: request.format
    })
  });

  return responseToSpeechResult(response, request.format);
}

async function synthesizeAliyunTts(
  request: NormalizedSynthesizeSpeechRequest,
  fetchImpl: typeof fetch
): Promise<SynthesizeSpeechResponse> {
  const apiKey = request.apiKey;
  if (!apiKey) {
    return {
      ok: false,
      error: "Aliyun DashScope API Key is required."
    };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`
  };
  const response = await fetchImpl(request.endpoint || DEFAULT_ALIYUN_TTS_ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: request.model || DEFAULT_ALIYUN_TTS_MODEL,
      input: {
        text: request.text,
        voice: request.voice || DEFAULT_ALIYUN_TTS_VOICE,
        format: request.format,
        sample_rate: request.sampleRate ?? DEFAULT_ALIYUN_SAMPLE_RATE,
        rate: request.rate,
        pitch: request.pitch
      }
    })
  });

  return responseToSpeechResult(response, request.format);
}

async function synthesizeMiniMaxTts(
  request: NormalizedSynthesizeSpeechRequest,
  fetchImpl: typeof fetch
): Promise<SynthesizeSpeechResponse> {
  const audioFormat = request.format ?? "mp3";
  const apiKey = request.apiKey;
  if (!apiKey) {
    return {
      ok: false,
      error: "MiniMax API Key is required."
    };
  }

  const response = await fetchImpl(request.endpoint || request.baseUrl || DEFAULT_MINIMAX_TTS_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: request.model || DEFAULT_MINIMAX_TTS_MODEL,
      text: request.text,
      stream: false,
      language_boost: request.locale === "zh" ? "Chinese" : "English",
      output_format: "hex",
      voice_setting: {
        voice_id: request.voice || DEFAULT_MINIMAX_TTS_VOICE,
        speed: request.rate,
        vol: 1,
        pitch: minimaxPitchFromRatio(request.pitch)
      },
      audio_setting: {
        sample_rate: request.sampleRate ?? DEFAULT_MINIMAX_SAMPLE_RATE,
        bitrate: 128000,
        format: minimaxAudioFormat(audioFormat),
        channel: 1
      }
    })
  });

  return responseToSpeechResult(response, audioFormat);
}

async function synthesizeVolcengineTts(
  request: NormalizedSynthesizeSpeechRequest,
  fetchImpl: typeof fetch
): Promise<SynthesizeSpeechResponse> {
  const audioFormat = request.format ?? "mp3";
  const appId = request.appId;
  const token = request.apiKey;
  if (!appId) {
    return {
      ok: false,
      error: "Volcengine App ID is required."
    };
  }
  if (!token) {
    return {
      ok: false,
      error: "Volcengine Access Token is required."
    };
  }

  const response = await fetchImpl(request.endpoint || request.baseUrl || DEFAULT_VOLCENGINE_TTS_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer;${token}`
    },
    body: JSON.stringify({
      app: {
        appid: appId,
        token,
        cluster: request.model || DEFAULT_VOLCENGINE_TTS_CLUSTER
      },
      user: {
        uid: "jarvis"
      },
      audio: {
        voice_type: request.voice || DEFAULT_VOLCENGINE_TTS_VOICE,
        encoding: volcengineAudioEncoding(audioFormat),
        rate: request.sampleRate ?? DEFAULT_VOLCENGINE_SAMPLE_RATE,
        speed_ratio: request.rate,
        volume_ratio: 1,
        pitch_ratio: request.pitch
      },
      request: {
        reqid: createRequestId(),
        text: request.text,
        text_type: "plain",
        operation: "query"
      }
    })
  });

  return responseToSpeechResult(response, audioFormat);
}

async function synthesizeCustomTts(
  request: NormalizedSynthesizeSpeechRequest,
  fetchImpl: typeof fetch
): Promise<SynthesizeSpeechResponse> {
  const endpoint = customSpeechUrl(request);
  if (!endpoint) {
    return {
      ok: false,
      error: "TTS provider endpoint is required."
    };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };
  if (request.apiKey) {
    headers.Authorization = `Bearer ${request.apiKey}`;
  }

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      provider: request.provider,
      text: request.text,
      input: request.text,
      locale: request.locale,
      voice: request.voice || request.packageId,
      model: request.model,
      rate: request.rate,
      speed: request.rate,
      pitch: request.pitch,
      format: request.format
    })
  });

  return responseToSpeechResult(response, request.format);
}

export async function synthesizeSpeechWithProvider(
  request: unknown,
  options: SynthesizeSpeechOptions = {}
): Promise<SynthesizeSpeechResponse> {
  const source = request && typeof request === "object" ? request as { provider?: string } : {};
  if (firstNonEmpty(source.provider, options.env?.JARVIS_TTS_PROVIDER)?.toLowerCase() === "chattts") {
    return { ok: false, error: "ChatTTS has been removed. Select a supported TTS provider explicitly." };
  }
  const normalizedRequest = normalizeSynthesizeSpeechRequest(request, options);
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!normalizedRequest.text.trim()) {
    return {
      ok: false,
      error: "Text is required."
    };
  }

  try {
    if (normalizedRequest.provider === "openai") {
      return await synthesizeOpenAiCompatibleTts(normalizedRequest, fetchImpl);
    }

    if (normalizedRequest.provider === "aliyun") {
      return await synthesizeAliyunTts(normalizedRequest, fetchImpl);
    }

    if (normalizedRequest.provider === "minimax") {
      return await synthesizeMiniMaxTts(normalizedRequest, fetchImpl);
    }

    if (normalizedRequest.provider === "volcengine") {
      return await synthesizeVolcengineTts(normalizedRequest, fetchImpl);
    }

    return await synthesizeCustomTts(normalizedRequest, fetchImpl);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}
