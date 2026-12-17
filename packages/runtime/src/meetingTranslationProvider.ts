import type {
  MeetingPipelineTranscript,
  MeetingTranslationAdapter,
  MeetingTranslationResult
} from "./meetingAudioPipeline";

export type MeetingTranslationProviderId = "openai" | "custom";

export type MeetingTranslationProviderOptions = {
  provider?: MeetingTranslationProviderId;
  endpoint?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  systemPrompt?: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_TRANSLATION_MODEL = "gpt-4o-mini";
const DEFAULT_SYSTEM_PROMPT =
  "You translate meeting transcripts for a real-time AI meeting assistant. Preserve wake words, names, task wording, and punctuation. Return only the translated text.";

type NormalizedMeetingTranslationProviderOptions = {
  provider: MeetingTranslationProviderId;
  endpoint?: string;
  baseUrl?: string;
  apiKey?: string;
  model: string;
  systemPrompt: string;
  fetchImpl: typeof fetch;
};

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  return values.find(value => typeof value === "string" && value.trim())?.trim();
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function chatCompletionsUrl(options: NormalizedMeetingTranslationProviderOptions): string {
  if (options.endpoint) {
    return options.endpoint;
  }

  const baseUrl = trimTrailingSlash(options.baseUrl || DEFAULT_OPENAI_BASE_URL);
  return baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
}

function normalizeOptions(options: MeetingTranslationProviderOptions): NormalizedMeetingTranslationProviderOptions {
  const provider = options.provider === "custom" ? "custom" : "openai";

  return {
    provider,
    endpoint: firstNonEmpty(options.endpoint, options.env?.JARVIS_TRANSLATION_ENDPOINT),
    baseUrl: firstNonEmpty(options.baseUrl, options.env?.JARVIS_TRANSLATION_BASE_URL),
    apiKey: firstNonEmpty(options.apiKey, options.env?.JARVIS_TRANSLATION_API_KEY),
    model: firstNonEmpty(options.model, options.env?.JARVIS_TRANSLATION_MODEL) ?? DEFAULT_TRANSLATION_MODEL,
    systemPrompt:
      firstNonEmpty(options.systemPrompt, options.env?.JARVIS_TRANSLATION_SYSTEM_PROMPT) ?? DEFAULT_SYSTEM_PROMPT,
    fetchImpl: options.fetchImpl ?? fetch
  };
}

function normalizeTranslatedText(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const choices = Array.isArray(source.choices) ? source.choices : [];
  const firstChoice = choices[0] && typeof choices[0] === "object" ? (choices[0] as Record<string, unknown>) : {};
  const message = firstChoice.message && typeof firstChoice.message === "object"
    ? (firstChoice.message as Record<string, unknown>)
    : {};
  const content = firstNonEmpty(
    typeof message.content === "string" ? message.content : undefined,
    typeof source.translatedText === "string" ? source.translatedText : undefined,
    typeof source.translation === "string" ? source.translation : undefined,
    typeof source.text === "string" ? source.text : undefined,
    typeof source.result === "string" ? source.result : undefined
  );

  return content ?? "";
}

function normalizeSourceLanguage(value: unknown, fallback?: string): string | undefined {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return firstNonEmpty(
    typeof source.sourceLanguage === "string" ? source.sourceLanguage : undefined,
    typeof source.source_language === "string" ? source.source_language : undefined,
    fallback
  );
}

function normalizeTargetLanguage(value: unknown, fallback: string): string {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return firstNonEmpty(
    typeof source.targetLanguage === "string" ? source.targetLanguage : undefined,
    typeof source.target_language === "string" ? source.target_language : undefined,
    fallback
  ) ?? fallback;
}

async function fetchJsonTranslation(
  options: NormalizedMeetingTranslationProviderOptions,
  body: Record<string, unknown>
): Promise<unknown> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };
  if (options.apiKey) {
    headers.Authorization = `Bearer ${options.apiKey}`;
  }

  const response = await options.fetchImpl(chatCompletionsUrl(options), {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw new Error(await response.text().catch(() => response.statusText));
  }

  const contentType = response.headers.get("content-type") ?? "application/json";
  return contentType.toLowerCase().includes("application/json") ? response.json() : response.text();
}

export function createMeetingTranslationProvider(
  options: MeetingTranslationProviderOptions = {}
): MeetingTranslationAdapter {
  const normalizedOptions = normalizeOptions(options);

  return {
    async translate(transcript: MeetingPipelineTranscript, targetLanguage: string): Promise<MeetingTranslationResult> {
      const text = transcript.text.trim();
      const sourceLanguage = transcript.language;

      if (!text || (sourceLanguage && sourceLanguage === targetLanguage)) {
        return {
          text,
          ...(sourceLanguage ? { sourceLanguage } : {}),
          targetLanguage
        };
      }

      const payload =
        normalizedOptions.provider === "custom"
          ? {
              provider: "custom",
              model: normalizedOptions.model,
              text,
              sourceLanguage,
              targetLanguage,
              transcriptId: transcript.id
            }
          : {
              model: normalizedOptions.model,
              temperature: 0,
              messages: [
                {
                  role: "system",
                  content: normalizedOptions.systemPrompt
                },
                {
                  role: "user",
                  content: `Translate this meeting transcript from ${sourceLanguage ?? "auto"} to ${targetLanguage}. Return only translated text.\n\n${text}`
                }
              ]
            };
      const parsed = await fetchJsonTranslation(normalizedOptions, payload);

      return {
        text: normalizeTranslatedText(parsed),
        ...(normalizeSourceLanguage(parsed, sourceLanguage) ? { sourceLanguage: normalizeSourceLanguage(parsed, sourceLanguage) } : {}),
        targetLanguage: normalizeTargetLanguage(parsed, targetLanguage)
      };
    }
  };
}
