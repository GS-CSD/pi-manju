import type { MeetingAsrAdapter, MeetingAsrResult, MeetingAudioFrame } from "./meetingAudioPipeline";

export type MeetingAsrProviderId = "aliyun" | "openai" | "custom";

export type MeetingAsrProviderOptions = {
  provider?: MeetingAsrProviderId;
  endpoint?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  language?: string;
  filename?: string;
  mimeType?: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_OPENAI_ASR_MODEL = "whisper-1";
const DEFAULT_ALIYUN_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";
const DEFAULT_ALIYUN_ASR_MODEL = "qwen3-asr-flash";
const DEFAULT_ASR_FILENAME = "meeting-audio.wav";
const DEFAULT_ASR_MIME_TYPE = "audio/wav";

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  return values.find(value => typeof value === "string" && value.trim())?.trim();
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function transcriptionUrl(options: NormalizedMeetingAsrProviderOptions): string {
  if (options.endpoint) {
    return options.endpoint;
  }

  if (options.provider === "aliyun") {
    const baseUrl = trimTrailingSlash(options.baseUrl || DEFAULT_ALIYUN_BASE_URL);
    return baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  }

  const baseUrl = trimTrailingSlash(options.baseUrl || DEFAULT_OPENAI_BASE_URL);
  return baseUrl.endsWith("/audio/transcriptions") ? baseUrl : `${baseUrl}/audio/transcriptions`;
}

function confidenceFromVerboseJson(value: unknown): number | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const source = value as Record<string, unknown>;
  if (typeof source.confidence === "number") {
    return Math.max(0, Math.min(1, source.confidence));
  }

  const segments = Array.isArray(source.segments) ? source.segments : [];
  const logProbabilities = segments
    .map(segment =>
      segment && typeof segment === "object" && typeof (segment as Record<string, unknown>).avg_logprob === "number"
        ? ((segment as Record<string, unknown>).avg_logprob as number)
        : undefined
    )
    .filter((logProbability): logProbability is number => typeof logProbability === "number");

  if (logProbabilities.length === 0) {
    return undefined;
  }

  const averageLogProbability =
    logProbabilities.reduce((total, logProbability) => total + logProbability, 0) / logProbabilities.length;
  return Math.max(0, Math.min(1, Math.exp(averageLogProbability)));
}

function parseAsrResponse(value: unknown): MeetingAsrResult {
  if (typeof value === "string") {
    return {
      text: value,
      final: true
    };
  }

  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const text =
    typeof source.text === "string"
      ? source.text
      : typeof source.transcript === "string"
        ? source.transcript
        : typeof source.result === "string"
          ? source.result
          : "";
  const final = typeof source.final === "boolean" ? source.final : true;
  const language =
    typeof source.language === "string"
      ? source.language
      : typeof source.detected_language === "string"
        ? source.detected_language
        : undefined;
  const confidence = confidenceFromVerboseJson(source);

  return {
    text,
    final,
    ...(language ? { language } : {}),
    ...(typeof confidence === "number" ? { confidence } : {})
  };
}

function parseAliyunAsrResponse(value: unknown): MeetingAsrResult {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const choices = Array.isArray(source.choices) ? source.choices : [];
  const firstChoice = choices[0] && typeof choices[0] === "object" ? (choices[0] as Record<string, unknown>) : {};
  const message = firstChoice.message && typeof firstChoice.message === "object" ? (firstChoice.message as Record<string, unknown>) : {};
  const delta = firstChoice.delta && typeof firstChoice.delta === "object" ? (firstChoice.delta as Record<string, unknown>) : {};
  const content = typeof message.content === "string" ? message.content : typeof delta.content === "string" ? delta.content : "";

  return {
    text: content.trim(),
    final: true
  };
}

function base64FromBytes(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

function audioDataUrl(frame: MeetingAudioFrame, mimeType: string): string {
  return `data:${mimeType};base64,${base64FromBytes(frame.audio)}`;
}

type NormalizedMeetingAsrProviderOptions = {
  provider: MeetingAsrProviderId;
  endpoint?: string;
  baseUrl?: string;
  apiKey?: string;
  model: string;
  language?: string;
  filename: string;
  mimeType: string;
  fetchImpl: typeof fetch;
};

function normalizeOptions(options: MeetingAsrProviderOptions): NormalizedMeetingAsrProviderOptions {
  const providerCandidate = firstNonEmpty(options.provider, options.env?.JARVIS_ASR_PROVIDER);
  const provider =
    providerCandidate === "openai" || providerCandidate === "custom" || providerCandidate === "aliyun"
      ? providerCandidate
      : "aliyun";

  return {
    provider,
    endpoint: firstNonEmpty(options.endpoint, options.env?.JARVIS_ASR_ENDPOINT),
    baseUrl: firstNonEmpty(options.baseUrl, options.env?.JARVIS_ASR_BASE_URL),
    apiKey: firstNonEmpty(
      options.apiKey,
      provider === "aliyun" ? options.env?.DASHSCOPE_API_KEY : undefined,
      provider === "aliyun" ? options.env?.ALIYUN_DASHSCOPE_API_KEY : undefined,
      provider === "aliyun" ? options.env?.ALIBABA_CLOUD_API_KEY : undefined,
      options.env?.JARVIS_ASR_API_KEY
    ),
    model:
      firstNonEmpty(options.model, options.env?.JARVIS_ASR_MODEL) ??
      (provider === "aliyun" ? DEFAULT_ALIYUN_ASR_MODEL : DEFAULT_OPENAI_ASR_MODEL),
    language: firstNonEmpty(options.language, options.env?.JARVIS_ASR_LANGUAGE),
    filename: firstNonEmpty(options.filename, options.env?.JARVIS_ASR_FILENAME) ?? DEFAULT_ASR_FILENAME,
    mimeType: firstNonEmpty(options.mimeType, options.env?.JARVIS_ASR_MIME_TYPE) ?? DEFAULT_ASR_MIME_TYPE,
    fetchImpl: options.fetchImpl ?? fetch
  };
}

function appendAudioFile(form: FormData, frame: MeetingAudioFrame, options: NormalizedMeetingAsrProviderOptions): void {
  const bytes = frame.audio.byteOffset === 0 && frame.audio.byteLength === frame.audio.buffer.byteLength
    ? frame.audio
    : frame.audio.slice();
  const file = new Blob([bytes as BlobPart], {
    type: options.mimeType
  });
  form.append("file", file, options.filename);
}

export function createMeetingAsrProvider(options: MeetingAsrProviderOptions = {}): MeetingAsrAdapter {
  const normalizedOptions = normalizeOptions(options);

  return {
    async transcribe(frame) {
      if (frame.audio.byteLength === 0) {
        return {
          text: "",
          final: false,
          confidence: 0
        };
      }

      if (normalizedOptions.provider === "aliyun") {
        if (!normalizedOptions.apiKey) {
          throw new Error("Aliyun DashScope API Key is required.");
        }

        const response = await normalizedOptions.fetchImpl(transcriptionUrl(normalizedOptions), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${normalizedOptions.apiKey}`
          },
          body: JSON.stringify({
            model: normalizedOptions.model,
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "input_audio",
                    input_audio: {
                      data: audioDataUrl(frame, normalizedOptions.mimeType)
                    }
                  }
                ]
              }
            ],
            asr_options: {
              enable_itn: false,
              ...(normalizedOptions.language ? { language: normalizedOptions.language } : {})
            },
            stream: false
          })
        });

        if (!response.ok) {
          throw new Error(await response.text().catch(() => response.statusText));
        }

        const contentType = response.headers.get("content-type") ?? "application/json";
        return contentType.toLowerCase().includes("application/json")
          ? parseAliyunAsrResponse(await response.json())
          : parseAsrResponse(await response.text());
      }

      const form = new FormData();
      appendAudioFile(form, frame, normalizedOptions);
      form.append("model", normalizedOptions.model);
      form.append("response_format", "verbose_json");
      if (normalizedOptions.language) {
        form.append("language", normalizedOptions.language);
      }

      if (normalizedOptions.provider === "custom") {
        form.append("provider", "custom");
        form.append("sessionId", frame.sessionId);
        form.append("bridgeId", frame.bridgeId);
        if (typeof frame.capturedAtMs === "number") {
          form.append("capturedAtMs", String(frame.capturedAtMs));
        }
      }

      const headers: Record<string, string> = {};
      if (normalizedOptions.apiKey) {
        headers.Authorization = `Bearer ${normalizedOptions.apiKey}`;
      }

      const response = await normalizedOptions.fetchImpl(transcriptionUrl(normalizedOptions), {
        method: "POST",
        headers,
        body: form
      });

      if (!response.ok) {
        throw new Error(await response.text().catch(() => response.statusText));
      }

      const contentType = response.headers.get("content-type") ?? "application/json";
      if (contentType.toLowerCase().includes("application/json")) {
        return parseAsrResponse(await response.json());
      }

      return parseAsrResponse(await response.text());
    }
  };
}
