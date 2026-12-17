import type { JarvisEvent } from "@jarvis/shared";
import type { ModelCapabilityId } from "@jarvis/runtime/videoStudio/providerHub";

export type AskAiRequest = {
  message: string;
  locale?: "zh" | "en";
  config?: AskAiConfig;
  imageDataUrl?: string;
  imageDataUrls?: string[];
  imageOptions?: ImageGenerationOptions;
  skipToolContexts?: boolean;
  agentRequestId?: string;
  streamStepId?: string;
};

export type AskAiConfig = {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
};

export type ImageGenerationOptions = {
  size?: "1024x1024" | "1024x1536" | "1536x1024" | "auto";
  quality?: "low" | "medium" | "high" | "auto";
  outputFormat?: "png" | "jpeg" | "webp";
  count?: number;
};

export type AskAiResponse = {
  text: string;
  configured: boolean;
  model?: string;
  error?: string;
  message?: string;
  toolResults?: ToolContext[];
};

export type AgentProgressEvent =
  | { requestId: string; kind?: "runtime.event"; event: JarvisEvent }
  | { requestId: string; kind: "model.delta"; stepId: string; delta: string; event?: never };

type LlmEnvironment = Record<string, string | undefined>;
type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

type ChatCompletionResponse = {
  choices?: Array<{
    delta?: {
      content?: unknown;
    };
    message?: {
      content?: unknown;
    };
    text?: unknown;
  }>;
};

type ChatMessageContent =
  | string
  | Array<
      | {
          type: "text";
          text: string;
        }
      | {
          type: "image_url";
          image_url: {
            url: string;
          };
        }
    >;

type ChatMessage = {
  role: "system" | "user";
  content: ChatMessageContent;
};

export type ToolContext = {
  label: string;
  content: string;
  data?: unknown;
};

type GeneratedArtifact = {
  kind: "image" | "video";
  url: string;
  prompt?: string;
};

const IMAGE_URL_PATTERN = /\.(?:png|jpe?g|gif|webp|avif)(?:[?#].*)?$/i;
const VIDEO_URL_PATTERN = /\.(?:mp4|webm|mov|m4v|m3u8)(?:[?#].*)?$/i;

type NewsSearchArticle = {
  title: string;
  url: string;
  source?: string;
  published?: string;
  language?: string;
};

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const JARVIS_PREVIEW_PORTS = new Set(["54643", "60218", "60219", "60223", "60243", "60244", "60444"]);

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function chatCompletionsUrl(baseUrl: string): string {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  try {
    const parsedUrl = new URL(normalizedBaseUrl);
    if (parsedUrl.pathname.replace(/\/+$/, "").endsWith("/chat/completions")) {
      return normalizedBaseUrl;
    }
  } catch {
    // Keep the legacy string behavior for non-standard local gateway values.
  }

  if (normalizedBaseUrl.endsWith("/chat/completions")) {
    return normalizedBaseUrl;
  }

  if (!normalizedBaseUrl.endsWith("/v1")) {
    return `${normalizedBaseUrl}/v1/chat/completions`;
  }

  return `${normalizedBaseUrl}/chat/completions`;
}

function responsesUrl(baseUrl: string): string {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  try {
    const parsedUrl = new URL(normalizedBaseUrl);
    const pathName = parsedUrl.pathname.replace(/\/+$/, "");
    if (pathName.toLowerCase().endsWith("/responses")) {
      return normalizedBaseUrl;
    }
  } catch {
    // Keep the legacy string behavior for non-standard local gateway values.
  }

  if (normalizedBaseUrl.endsWith("/responses")) {
    return normalizedBaseUrl;
  }

  if (!normalizedBaseUrl.endsWith("/v1")) {
    return `${normalizedBaseUrl}/v1/responses`;
  }

  return `${normalizedBaseUrl}/responses`;
}

function imageGenerationsUrl(baseUrl: string): string {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  try {
    const parsedUrl = new URL(normalizedBaseUrl);
    const pathName = parsedUrl.pathname.replace(/\/+$/, "");
    const lowerPath = pathName.toLowerCase();

    if (lowerPath.endsWith("/images/generations") || lowerPath.endsWith("/image/generate") || lowerPath.endsWith("/generate")) {
      return normalizedBaseUrl;
    }

    if (!pathName || pathName === "/") {
      parsedUrl.pathname = "/v1/images/generations";
      return parsedUrl.toString();
    }

    if (lowerPath.endsWith("/v1")) {
      parsedUrl.pathname = `${pathName}/images/generations`;
      return parsedUrl.toString();
    }

    return `${normalizedBaseUrl}/v1/images/generations`;
  } catch {
    if (normalizedBaseUrl.endsWith("/images/generations")) {
      return normalizedBaseUrl;
    }

    if (normalizedBaseUrl.endsWith("/v1")) {
      return `${normalizedBaseUrl}/images/generations`;
    }

    return `${normalizedBaseUrl}/v1/images/generations`;
  }
}

function isImageGenerationRequest(message: string): boolean {
  const normalizedMessage = message.trim().toLowerCase();
  if (!normalizedMessage) {
    return false;
  }

  return (
    /(?:生成|画|绘制|做|给我|来一张|出一张|创建).{0,20}(?:图片|图像|图|照片|海报|插画)/i.test(normalizedMessage) ||
    /(?:图片|图像|照片|海报|插画).{0,20}(?:生成|画|绘制|做|创建)/i.test(normalizedMessage) ||
    /\b(?:generate|create|draw|make)\b.{0,40}\b(?:image|picture|photo|poster|illustration)\b/i.test(normalizedMessage)
  );
}

export function requiredModelCapabilitiesForRequest(request: Pick<AskAiRequest, "message">): ModelCapabilityId[] {
  return isImageGenerationRequest(request.message)
    ? ["image.generate"]
    : ["responses", "chat.completions"];
}

function isDedicatedImageGenerationModel(model: string | undefined): boolean {
  const normalizedModel = (model ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!normalizedModel) {
    return false;
  }

  return (
    normalizedModel.includes("gpt-image") ||
    normalizedModel.includes("dall-e") ||
    normalizedModel.includes("imagen") ||
    normalizedModel.includes("flux") ||
    normalizedModel.includes("sdxl") ||
    normalizedModel.includes("stable-diffusion") ||
    normalizedModel.includes("midjourney") ||
    normalizedModel.includes("image-model")
  );
}

function shouldUseImageGenerationEndpoint(message: string, model: string | undefined): boolean {
  return isImageGenerationRequest(message) && isDedicatedImageGenerationModel(model);
}

function modelCapabilityMismatchMessage(locale: AskAiRequest["locale"]): string {
  return locale === "en"
    ? "The configured model is dedicated to image generation and cannot answer normal chat. Confirm and select a text model for conversations."
    : "当前配置的是图片生成专用模型，不能处理普通聊天。请确认并选择具备文本能力的模型。";
}

function shouldUseResponsesApi(
  model: string | undefined,
  baseUrl: string | undefined,
  requiresResponsesTool = false
): boolean {
  const normalizedModel = (model ?? "").trim().toLowerCase();
  if (!/^gpt-5(?:[.\-_]|$)/.test(normalizedModel)) {
    return false;
  }

  try {
    const parsedUrl = new URL((baseUrl ?? "").trim());
    const pathname = parsedUrl.pathname.replace(/\/+$/, "").toLowerCase();
    return pathname.endsWith("/responses") || parsedUrl.hostname.toLowerCase() === "api.openai.com" || requiresResponsesTool;
  } catch {
    return requiresResponsesTool;
  }
}

function normalizeImageGenerationOptions(options: ImageGenerationOptions | undefined): Required<ImageGenerationOptions> {
  const size = options?.size && ["1024x1024", "1024x1536", "1536x1024", "auto"].includes(options.size) ? options.size : "1024x1024";
  const quality = options?.quality && ["low", "medium", "high", "auto"].includes(options.quality) ? options.quality : "auto";
  const outputFormat =
    options?.outputFormat && ["png", "jpeg", "webp"].includes(options.outputFormat) ? options.outputFormat : "png";
  const count = Math.max(1, Math.min(4, Math.floor(Number(options?.count) || 1)));

  return {
    size,
    quality,
    outputFormat,
    count
  };
}

function responsesImageTools(message: string, options?: ImageGenerationOptions): Array<Record<string, unknown>> | undefined {
  if (!isImageGenerationRequest(message)) {
    return undefined;
  }

  const normalizedOptions = normalizeImageGenerationOptions(options);
  const tool: Record<string, unknown> = {
    type: "image_generation",
    action: "generate",
    size: normalizedOptions.size,
    output_format: normalizedOptions.outputFormat
  };

  if (normalizedOptions.quality !== "auto") {
    tool.quality = normalizedOptions.quality;
  }

  return [
    tool
  ];
}

function imageResponseInstruction(locale: AskAiRequest["locale"]): string {
  if (locale === "en") {
    return "If you generate or return an image, include a renderable Markdown image link, an https image URL, or a data:image base64 URL in the response.";
  }

  return "如果你生成或返回图片，请在回复中包含可渲染的 Markdown 图片链接、https 图片 URL，或 data:image base64 URL。";
}

function isJarvisPreviewUrl(baseUrl: string): boolean {
  try {
    const parsedUrl = new URL(baseUrl.trim());
    const hostname = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const isLocalHost = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
    return isLocalHost && JARVIS_PREVIEW_PORTS.has(parsedUrl.port);
  } catch {
    return false;
  }
}

function firstDefinedString(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return undefined;
}

function configuredModel(env: LlmEnvironment, requestConfig?: AskAiConfig): {
  baseUrl: string;
  apiKey?: string;
  model?: string;
} {
  const apiKey = firstDefinedString(requestConfig?.apiKey, env.JARVIS_LLM_API_KEY, env.OPENAI_API_KEY);
  const model = firstDefinedString(requestConfig?.model, env.JARVIS_LLM_MODEL, env.OPENAI_MODEL);
  const baseUrl =
    firstDefinedString(requestConfig?.baseUrl, env.JARVIS_LLM_BASE_URL, env.OPENAI_BASE_URL) ??
    (apiKey || model ? DEFAULT_OPENAI_BASE_URL : undefined);

  return {
    baseUrl: baseUrl ?? "",
    apiKey,
    model
  };
}

function setupMessage(locale: AskAiRequest["locale"]): string {
  if (locale === "en") {
    return "The real AI bridge is ready, but no model is configured yet. Set JARVIS_LLM_BASE_URL, JARVIS_LLM_MODEL, and optionally JARVIS_LLM_API_KEY, then restart Jarvis.";
  }

  return "真实 AI 桥接已接好，但还没有配置模型。请设置 JARVIS_LLM_BASE_URL、JARVIS_LLM_MODEL，云模型再设置 JARVIS_LLM_API_KEY，然后重启 Jarvis。";
}

function systemPrompt(locale: AskAiRequest["locale"]): string {
  if (locale === "en") {
    return "You are J.A.R.V.I.S, a concise desktop AI assistant. Answer naturally and honestly. If asked to operate the computer, say that native execution requires the desktop executor and permission gate.";
  }

  return "你是 J.A.R.V.I.S，一个简洁、可靠的桌面 AI 助手。自然回答用户问题，不要假装已经执行系统操作；涉及电脑操作时说明需要桌面执行器和权限门。";
}

function toolEnhancedSystemPrompt(locale: AskAiRequest["locale"], toolContexts: ToolContext[]): string {
  const basePrompt = systemPrompt(locale);

  if (toolContexts.length === 0) {
    return basePrompt;
  }

  const toolText = toolContexts.map(context => `【${context.label}】\n${context.content}`).join("\n\n");

  if (locale === "en") {
    return `${basePrompt}\n\nLive tool results are available below. Use them as current evidence, mention uncertainty when needed, and do not claim browsing beyond these results.\n\n${toolText}`;
  }

  return `${basePrompt}\n\n以下是实时工具结果。请把它们当作当前证据来回答；如果信息有限，请说明不确定性，不要声称执行了这些结果之外的联网浏览。\n\n${toolText}`;
}

function userMessageContent(request: AskAiRequest): ChatMessageContent {
  const imageDataUrls = [...(request.imageDataUrls ?? []), ...(request.imageDataUrl ? [request.imageDataUrl] : [])].filter(
    Boolean
  );
  const uniqueImageDataUrls = [...new Set(imageDataUrls)];

  if (uniqueImageDataUrls.length === 0) {
    return request.message;
  }

  return [
    {
      type: "text",
      text: request.message
    },
    ...uniqueImageDataUrls.map(url => ({
      type: "image_url",
      image_url: {
        url
      }
    }) as const)
  ];
}

function chatMessages(request: AskAiRequest, toolContexts: ToolContext[]): ChatMessage[] {
  return [
    {
      role: "system",
      content: toolEnhancedSystemPrompt(request.locale, toolContexts)
    },
    {
      role: "user",
      content: userMessageContent(request)
    }
  ];
}

function responsesInputText(request: AskAiRequest, toolContexts: ToolContext[]): string | ChatMessageContent {
  const content = userMessageContent(request);
  if (typeof content !== "string") {
    return content;
  }

  if (toolContexts.length === 0) {
    return content;
  }

  const contextText = toolContexts.map(context => `${context.label}\n${context.content}`).join("\n\n");
  return `Context:\n${contextText}\n\nUser: ${content}`;
}

function weatherCodeLabel(code: number | undefined, locale: AskAiRequest["locale"]): string {
  const zhLabels: Record<number, string> = {
    0: "晴",
    1: "大部晴朗",
    2: "局部多云",
    3: "阴",
    45: "雾",
    48: "雾凇",
    51: "小毛毛雨",
    53: "中等毛毛雨",
    55: "较强毛毛雨",
    61: "小雨",
    63: "中雨",
    65: "大雨",
    71: "小雪",
    73: "中雪",
    75: "大雪",
    80: "小阵雨",
    81: "中等阵雨",
    82: "强阵雨",
    95: "雷暴"
  };
  const enLabels: Record<number, string> = {
    0: "Clear",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    95: "Thunderstorm"
  };

  if (typeof code !== "number") {
    return locale === "en" ? "Unknown" : "未知";
  }

  return locale === "en" ? enLabels[code] ?? `Weather code ${code}` : zhLabels[code] ?? `天气代码 ${code}`;
}

type WeatherPlace = {
  name?: string;
  region?: string;
  country?: string;
  latitude: number;
  longitude: number;
  inferredFromIp?: boolean;
};

function isWeatherQuestion(message: string): boolean {
  return /(天气|气温|下雨|降雨|weather|temperature|rain)/i.test(message.trim());
}

function normalizeWeatherLocation(value: string | undefined): string | null {
  const cleaned = (value ?? "")
    .replace(/^(我想知道|请问|帮我|麻烦|查|看)\s*/, "")
    .replace(/^(今天|今日|现在|当前|实时|明天|这几天|today|current|now)\s*/i, "")
    .trim();

  if (!cleaned) {
    return null;
  }

  if (/^(今天|今日|现在|当前|实时|明天|这几天|天气|气温|下雨|降雨|today|current|now|weather|temperature|rain)$/i.test(cleaned)) {
    return null;
  }

  if (/^(我这里|这里|本地|当前位置|我的位置|当地|附近|所在城市|my location|here|local)$/i.test(cleaned)) {
    return null;
  }

  return cleaned;
}

function extractWeatherLocation(message: string): string | null {
  const normalized = message.trim();

  if (!isWeatherQuestion(normalized)) {
    return null;
  }

  const chineseMatch = normalized.match(/(?:查一下|查询|查看|看看|帮我看一下|帮我查一下)?\s*([\u4e00-\u9fa5A-Za-z\s.-]{2,40}?)(?:今天|现在|当前|实时|明天|这几天)?(?:的)?(?:天气|气温|下雨|降雨)/);
  if (chineseMatch?.[1]) {
    return normalizeWeatherLocation(chineseMatch[1]);
  }

  const englishMatch =
    normalized.match(/(?:weather|temperature|rain)\s+(?:in|for)\s+([A-Za-z\s.-]{2,60})/i) ??
    normalized.match(/([A-Za-z\s.-]{2,60})\s+(?:weather|temperature|rain)/i);

  return normalizeWeatherLocation(englishMatch?.[1]);
}

async function fetchIpWeatherPlace(fetchImpl: FetchLike): Promise<WeatherPlace | null> {
  const response = await fetchImpl("https://ipapi.co/json/", {
    method: "GET"
  });

  if (!response.ok) {
    return null;
  }

  const json = (await response.json()) as {
    city?: string;
    region?: string;
    region_name?: string;
    country_name?: string;
    country?: string;
    latitude?: number | string;
    longitude?: number | string;
  };
  const latitude = typeof json.latitude === "string" ? Number(json.latitude) : json.latitude;
  const longitude = typeof json.longitude === "string" ? Number(json.longitude) : json.longitude;

  if (typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }

  return {
    name: json.city,
    region: json.region ?? json.region_name,
    country: json.country_name ?? json.country,
    latitude,
    longitude,
    inferredFromIp: true
  };
}

async function fetchWeatherContext(
  message: string,
  locale: AskAiRequest["locale"],
  fetchImpl: FetchLike
): Promise<ToolContext | null> {
  const location = extractWeatherLocation(message);

  if (!location && !isWeatherQuestion(message)) {
    return null;
  }

  let place: WeatherPlace | null = null;
  if (location) {
    const geocodeUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=${locale === "en" ? "en" : "zh"}&format=json`;
    const geocodeResponse = await fetchImpl(geocodeUrl, {
      method: "GET"
    });

    if (!geocodeResponse.ok) {
      return {
        label: "天气查询",
        content: `位置查询失败：${geocodeResponse.status} ${geocodeResponse.statusText}`
      };
    }

    const geocodeJson = (await geocodeResponse.json()) as {
      results?: Array<{
        name?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
      }>;
    };
    const geocodePlace = geocodeJson.results?.[0];
    place =
      geocodePlace && typeof geocodePlace.latitude === "number" && typeof geocodePlace.longitude === "number"
        ? {
            name: geocodePlace.name,
            country: geocodePlace.country,
            latitude: geocodePlace.latitude,
            longitude: geocodePlace.longitude
          }
        : null;
  } else {
    place = await fetchIpWeatherPlace(fetchImpl);
  }

  if (!place || typeof place.latitude !== "number" || typeof place.longitude !== "number") {
    return {
      label: "天气查询",
      content: location
        ? `没有找到“${location}”的可用天气位置。`
        : "没有从当前 IP 推断出可用天气位置。请告诉我城市，例如“北京今天天气怎么样”。"
    };
  }

  const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&timezone=auto`;
  const forecastResponse = await fetchImpl(forecastUrl, {
    method: "GET"
  });

  if (!forecastResponse.ok) {
    return {
      label: "天气查询",
      content: `天气查询失败：${forecastResponse.status} ${forecastResponse.statusText}`
    };
  }

  const forecastJson = (await forecastResponse.json()) as {
    current?: {
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      precipitation?: number;
      weather_code?: number;
      wind_speed_10m?: number;
    };
    current_units?: Record<string, string>;
  };
  const current = forecastJson.current ?? {};
  const units = forecastJson.current_units ?? {};
  const placeName = [place.name, place.region, place.country].filter(Boolean).join(", ");

  return {
    label: "实时天气",
    content: [
      `查询地点：${placeName || location}`,
      place.inferredFromIp ? "定位方式：IP 推断，可能只精确到城市或运营商出口。" : "",
      `天气：${weatherCodeLabel(current.weather_code, locale)}`,
      `温度：${current.temperature_2m ?? "未知"}${units.temperature_2m ?? ""}`,
      `体感：${current.apparent_temperature ?? "未知"}${units.apparent_temperature ?? ""}`,
      `湿度：${current.relative_humidity_2m ?? "未知"}${units.relative_humidity_2m ?? ""}`,
      `降水：${current.precipitation ?? "未知"}${units.precipitation ?? ""}`,
      `风速：${current.wind_speed_10m ?? "未知"}${units.wind_speed_10m ?? ""}`,
      "来源：Open-Meteo 实时天气接口"
    ].filter(Boolean).join("\n")
  };
}

function shouldSearchWeb(message: string): boolean {
  return /(联网|搜索|搜一下|查一下|查询|最新|今天|实时|新闻|news|search|latest|current|today)/i.test(message);
}

function shouldSearchNews(message: string): boolean {
  return /(新闻|资讯|快讯|头条|news|headlines?)/i.test(message);
}

function searchQueryFromMessage(message: string): string {
  return message
    .replace(/^(请|帮我|麻烦)?\s*(联网)?\s*(搜索一下|搜一下|查一下|搜索|查询|看看)\s*/i, "")
    .replace(/^(please\s+)?(search|look up|find)\s+/i, "")
    .trim();
}

function newsQueryFromMessage(message: string): string {
  const query = searchQueryFromMessage(message)
    .replace(/(今天|今日|现在|当前|实时|最新|新闻|资讯|快讯|头条|消息|动态|today|current|latest|news|headlines?)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const fallbackQuery = searchQueryFromMessage(message) || message.trim();
  const normalizedQuery = query || fallbackQuery;

  if (/^ai$/i.test(normalizedQuery)) {
    return "artificial intelligence";
  }

  return normalizedQuery;
}

function formatGdeltSeenDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }

  const match = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!match) {
    return value;
  }

  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]} UTC`;
}

function flattenRelatedTopics(topics: unknown[], limit = 3): Array<{ text: string; url?: string }> {
  const results: Array<{ text: string; url?: string }> = [];

  for (const topic of topics) {
    if (results.length >= limit) {
      break;
    }

    const item = topic as {
      Text?: string;
      FirstURL?: string;
      Topics?: unknown[];
    };

    if (typeof item.Text === "string" && item.Text.trim()) {
      results.push({
        text: item.Text.trim(),
        url: typeof item.FirstURL === "string" ? item.FirstURL : undefined
      });
      continue;
    }

    if (Array.isArray(item.Topics)) {
      results.push(...flattenRelatedTopics(item.Topics, limit - results.length));
    }
  }

  return results.slice(0, limit);
}

function decodeXmlText(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .trim();
}

function textFromXmlTag(xml: string, tagName: string): string {
  const match = xml.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i"));
  return match ? decodeXmlText(match[1].replace(/<[^>]+>/g, " ")) : "";
}

function parseNewsRssItems(xml: string, limit = 5): NewsSearchArticle[] {
  const items = Array.from(xml.matchAll(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi))
    .map(match => {
      const itemXml = match[0];

      return {
        title: textFromXmlTag(itemXml, "title"),
        url: textFromXmlTag(itemXml, "link"),
        source: textFromXmlTag(itemXml, "source"),
        published: textFromXmlTag(itemXml, "pubDate")
      };
    })
    .filter(item => item.title || item.url)
    .slice(0, limit);

  return items;
}

function formatNewsSearchContext(
  query: string,
  sourceLabel: string,
  articles: NewsSearchArticle[],
  locale: AskAiRequest["locale"]
): ToolContext | null {
  if (articles.length === 0) {
    return null;
  }

  const lines =
    locale === "en"
      ? [`Query: ${query}`, `Source: ${sourceLabel}`]
      : [`查询：${query}`, `来源：${sourceLabel}`];

  for (const [index, article] of articles.entries()) {
    const source = article.source || (locale === "en" ? "Unknown source" : "未知来源");
    const details = [source, article.published, article.language].filter(Boolean).join(" / ");
    lines.push(
      locale === "en"
        ? `${index + 1}. ${article.title || article.url}${details ? ` (${details})` : ""}${article.url ? `\n   URL: ${article.url}` : ""}`
        : `${index + 1}. ${article.title || article.url}${details ? `（${details}）` : ""}${article.url ? `\n   链接：${article.url}` : ""}`
    );
  }

  return {
    label: locale === "en" ? "News search" : "新闻搜索",
    content: lines.join("\n")
  };
}

async function fetchNewsRssContext(
  query: string,
  locale: AskAiRequest["locale"],
  fetchImpl: FetchLike
): Promise<ToolContext | null> {
  const market = locale === "en" ? "en-US" : "zh-CN";
  const rssSources = [
    {
      label: "Bing News RSS",
      url: `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&mkt=${market}`
    },
    {
      label: "Google News RSS",
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${market}&gl=${locale === "en" ? "US" : "CN"}&ceid=${locale === "en" ? "US:en" : "CN:zh-Hans"}`
    }
  ];

  for (const source of rssSources) {
    try {
      const response = await fetchImpl(source.url, {
        method: "GET"
      });

      if (!response.ok) {
        continue;
      }

      const xml = await response.text();
      const context = formatNewsSearchContext(query, source.label, parseNewsRssItems(xml), locale);
      if (context) {
        return context;
      }
    } catch {
      continue;
    }
  }

  return null;
}

async function fetchNewsSearchContext(
  message: string,
  locale: AskAiRequest["locale"],
  fetchImpl: FetchLike
): Promise<ToolContext | null> {
  if (!shouldSearchNews(message)) {
    return null;
  }

  const query = newsQueryFromMessage(message);
  const searchUrl = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&format=json&maxrecords=5&sort=datedesc`;
  let response: Response;

  try {
    response = await fetchImpl(searchUrl, {
      method: "GET"
    });
  } catch {
    return fetchNewsRssContext(query, locale, fetchImpl);
  }

  if (response.ok) {
    const contentType = response.headers?.get("content-type") ?? "";
    if (!contentType || contentType.toLowerCase().includes("json")) {
      let json: {
        articles?: unknown[];
      };

      try {
        json = (await response.json()) as {
          articles?: unknown[];
        };
      } catch {
        json = {};
      }

      const articles = (json.articles ?? [])
        .map(article => {
          const item = article as {
            title?: unknown;
            url?: unknown;
            domain?: unknown;
            source?: unknown;
            sourceCountry?: unknown;
            sourcecountry?: unknown;
            seendate?: unknown;
            language?: unknown;
          };

          const sourceCountry =
            typeof item.sourceCountry === "string"
              ? item.sourceCountry.trim()
              : typeof item.sourcecountry === "string"
                ? item.sourcecountry.trim()
                : "";

          return {
            title: typeof item.title === "string" ? item.title.trim() : "",
            url: typeof item.url === "string" ? item.url.trim() : "",
            source:
              (typeof item.source === "string" ? item.source.trim() : "") ||
              (typeof item.domain === "string" ? item.domain.trim() : "") ||
              sourceCountry,
            published: formatGdeltSeenDate(item.seendate),
            language: typeof item.language === "string" ? item.language.trim() : ""
          };
        })
        .filter(article => article.title || article.url)
        .slice(0, 5);

      const context = formatNewsSearchContext(query, "GDELT Doc API news index", articles, locale);
      if (context) {
        return context;
      }
    }
  }

  return fetchNewsRssContext(query, locale, fetchImpl);
}

async function fetchSearchContext(
  message: string,
  locale: AskAiRequest["locale"],
  fetchImpl: FetchLike
): Promise<ToolContext | null> {
  if (!shouldSearchWeb(message) || extractWeatherLocation(message)) {
    return null;
  }

  const newsContext = await fetchNewsSearchContext(message, locale, fetchImpl);
  if (newsContext) {
    return newsContext;
  }

  const query = searchQueryFromMessage(message) || message;
  const searchUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1&kl=${locale === "en" ? "us-en" : "cn-zh"}`;
  const response = await fetchImpl(searchUrl, {
    method: "GET"
  });

  if (!response.ok) {
    return {
      label: "网页搜索",
      content: `搜索失败：${response.status} ${response.statusText}`
    };
  }

  const json = (await response.json()) as {
    AbstractText?: string;
    AbstractURL?: string;
    Heading?: string;
    RelatedTopics?: unknown[];
  };
  const lines = [`查询：${query}`];

  if (json.Heading) {
    lines.push(`标题：${json.Heading}`);
  }

  if (json.AbstractText) {
    lines.push(`摘要：${json.AbstractText}`);
  }

  if (json.AbstractURL) {
    lines.push(`来源：${json.AbstractURL}`);
  }

  for (const [index, topic] of flattenRelatedTopics(json.RelatedTopics ?? []).entries()) {
    lines.push(`相关结果 ${index + 1}：${topic.text}${topic.url ? ` (${topic.url})` : ""}`);
  }

  if (lines.length === 1) {
    lines.push("没有拿到明确摘要；请基于这一点说明搜索结果有限。");
  }

  return {
    label: "网页搜索",
    content: lines.join("\n")
  };
}

async function gatherToolContexts(
  request: AskAiRequest,
  fetchImpl: FetchLike
): Promise<ToolContext[]> {
  const weatherContext = await fetchWeatherContext(request.message, request.locale, fetchImpl).catch(error => ({
    label: "天气查询",
    content: `天气工具调用失败：${error instanceof Error ? error.message : String(error)}`
  }));

  const searchContext = await fetchSearchContext(request.message, request.locale, fetchImpl).catch(error => ({
    label: "网页搜索",
    content: `搜索工具调用失败：${error instanceof Error ? error.message : String(error)}`
  }));

  return [weatherContext, searchContext].filter((context): context is ToolContext => Boolean(context));
}

function kindFromMediaHints(
  recordType: string,
  mediaType: string | undefined,
  url: string | undefined,
  fallback: "image" | "video" = "image"
): "image" | "video" {
  if (recordType.includes("video") || mediaType?.startsWith("video/") || /^data:video\//i.test(url ?? "")) {
    return "video";
  }

  if (recordType.includes("image") || mediaType?.startsWith("image/") || /^data:image\//i.test(url ?? "")) {
    return "image";
  }

  if (url && VIDEO_URL_PATTERN.test(url)) {
    return "video";
  }

  if (url && IMAGE_URL_PATTERN.test(url)) {
    return "image";
  }

  return fallback;
}

function dataUrlFromBase64(
  value: string,
  mediaType: string | undefined,
  kind: "image" | "video"
): string {
  if (/^data:(?:image|video)\//i.test(value)) {
    return value;
  }

  const fallbackMime = kind === "video" ? "video/mp4" : "image/png";
  const mimeType =
    mediaType && mediaType.startsWith(`${kind}/`)
      ? mediaType
      : fallbackMime;
  return `data:${mimeType};base64,${value}`;
}

function sanitizeInlineSvg(svg: string): string {
  return svg
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function svgArtifactFromText(svg: string): GeneratedArtifact | null {
  const trimmedSvg = svg.trim();
  if (!/<svg\b/i.test(trimmedSvg) || !/<\/svg>/i.test(trimmedSvg)) {
    return null;
  }

  return {
    kind: "image",
    url: svgDataUrl(sanitizeInlineSvg(trimmedSvg)),
    prompt: "Inline SVG returned by model"
  };
}

function mediaArtifactFromContentPart(record: Record<string, unknown>): GeneratedArtifact | null {
  const partType = stringFromUnknown(record.type)?.toLowerCase() ?? "";
  const mediaType = stringFromUnknown(record.media_type) ?? stringFromUnknown(record.mediaType) ?? stringFromUnknown(record.mime_type);
  const directUrl =
    stringFromUnknown(record.url) ??
    stringFromUnknown(record.video_url) ??
    stringFromUnknown(record.videoUrl) ??
    stringFromUnknown(record.media_url) ??
    stringFromUnknown(record.mediaUrl) ??
    stringFromUnknown(record.output_video) ??
    stringFromUnknown(record.asset_url) ??
    stringFromUnknown(record.download_url) ??
    stringFromUnknown(record.image_url) ??
    stringFromUnknown(record.imageUrl) ??
    stringFromUnknown(record.src);
  const base64Media =
    stringFromUnknown(record.b64_json) ??
    stringFromUnknown(record.b64Json) ??
    stringFromUnknown(record.base64) ??
    (partType.includes("image") || partType.includes("video") || mediaType?.startsWith("image/") || mediaType?.startsWith("video/")
      ? stringFromUnknown(record.data)
      : undefined) ??
    (partType.includes("image") || partType.includes("video") ? stringFromUnknown(record.result) : undefined);

  if (directUrl) {
    return {
      kind: kindFromMediaHints(partType, mediaType, directUrl),
      url: directUrl
    };
  }

  if (base64Media) {
    const kind = kindFromMediaHints(partType, mediaType, base64Media);
    return {
      kind,
      url: dataUrlFromBase64(base64Media, mediaType, kind)
    };
  }

  const nestedMedia = record.video ?? record.video_url ?? record.videoUrl ?? record.media ?? record.source ?? record.image_url ?? record.imageUrl ?? record.image;
  if (nestedMedia && typeof nestedMedia === "object") {
    return mediaArtifactFromContentPart(nestedMedia as Record<string, unknown>);
  }

  return null;
}

function imageUrlFromContentPart(record: Record<string, unknown>): string | undefined {
  const artifact = mediaArtifactFromContentPart(record);
  return artifact?.url;
}

function responseTextFromContent(content: unknown): string | null {
  if (typeof content === "string") {
    return content.trim() ? content.trim() : null;
  }

  if (!Array.isArray(content)) {
    return null;
  }

  const parts = content
    .map(part => {
      if (typeof part === "string") {
        return part;
      }

      if (!part || typeof part !== "object") {
        return "";
      }

      const record = part as Record<string, unknown>;
      const text = stringFromUnknown(record.text) ?? stringFromUnknown(record.content);
      const artifact = mediaArtifactFromContentPart(record);
      const mediaText =
        artifact?.kind === "image"
          ? `![generated image](${artifact.url})`
          : artifact?.kind === "video"
            ? `Video: ${artifact.url}`
            : "";
      return [text, mediaText].filter(Boolean).join("\n");
    })
    .filter(Boolean);

  return parts.length > 0 ? parts.join("\n").trim() : null;
}

function responseTextFromJson(json: unknown): string | null {
  if (json && typeof json === "object") {
    const record = json as Record<string, unknown>;
    const outputText = responseTextFromContent(record.output_text);
    if (outputText) {
      return outputText;
    }

    const output = record.output;
    if (Array.isArray(output)) {
      const parts = output
        .map(item => {
          if (typeof item === "string") {
            return item;
          }

          if (!item || typeof item !== "object") {
            return "";
          }

          const itemRecord = item as Record<string, unknown>;
          return (
            responseTextFromContent(itemRecord.content) ??
            responseTextFromContent(itemRecord.text) ??
            responseTextFromContent(itemRecord.output_text)
          );
        })
        .filter(Boolean);

      if (parts.length > 0) {
        return parts.join("\n").trim();
      }
    }
  }

  const data = json as ChatCompletionResponse;
  const firstChoice = data.choices?.[0];
  const content = firstChoice?.message?.content ?? firstChoice?.delta?.content ?? firstChoice?.text;
  return responseTextFromContent(content);
}

function responseDeltaFromJson(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const record = json as Record<string, unknown>;
  const type = stringFromUnknown(record.type)?.toLowerCase();
  if (type?.endsWith("output_text.delta")) {
    return typeof record.delta === "string" ? record.delta : null;
  }

  const data = json as ChatCompletionResponse;
  const content = data.choices?.[0]?.delta?.content;
  return typeof content === "string" ? content : null;
}

function generatedImageText(locale: AskAiRequest["locale"]): string {
  return locale === "en" ? "Image generated." : "图片已生成。";
}

function generatedMediaText(artifacts: GeneratedArtifact[], locale: AskAiRequest["locale"]): string {
  const hasVideo = artifacts.some(artifact => artifact.kind === "video");
  const hasImage = artifacts.some(artifact => artifact.kind === "image");

  if (hasVideo && !hasImage) {
    return locale === "en" ? "Video generated." : "视频已生成。";
  }

  if (hasVideo && hasImage) {
    return locale === "en" ? "Media generated." : "媒体已生成。";
  }

  return generatedImageText(locale);
}

function generatedImageLabel(locale: AskAiRequest["locale"], index: number): string {
  const suffix = index > 1 ? ` #${index}` : "";
  return locale === "en" ? `Generated image${suffix}` : `生成图片${suffix}`;
}

function generatedArtifactLabel(artifact: GeneratedArtifact, locale: AskAiRequest["locale"], index: number): string {
  const suffix = index > 1 ? ` #${index}` : "";
  if (artifact.kind === "video") {
    return locale === "en" ? `Generated video${suffix}` : `生成视频${suffix}`;
  }

  return generatedImageLabel(locale, index);
}

function imageMimeType(contentType: string): string {
  const mimeType = contentType.split(";")[0]?.trim().toLowerCase();
  return mimeType && mimeType.startsWith("image/") ? mimeType : "image/png";
}

function videoMimeType(contentType: string): string {
  const mimeType = contentType.split(";")[0]?.trim().toLowerCase();
  return mimeType && mimeType.startsWith("video/") ? mimeType : "video/mp4";
}

function base64FromArrayBuffer(buffer: ArrayBuffer): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(buffer).toString("base64");
  }

  let binary = "";
  for (const byte of new Uint8Array(buffer)) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function artifactFromRecord(record: Record<string, unknown>): GeneratedArtifact | null {
  const recordType = stringFromUnknown(record.type)?.toLowerCase() ?? "";
  const mediaType = stringFromUnknown(record.media_type) ?? stringFromUnknown(record.mediaType) ?? stringFromUnknown(record.mime_type);
  const url =
    stringFromUnknown(record.url) ??
    stringFromUnknown(record.uri) ??
    stringFromUnknown(record.artifactUrl) ??
    stringFromUnknown(record.video_url) ??
    stringFromUnknown(record.videoUrl) ??
    stringFromUnknown(record.media_url) ??
    stringFromUnknown(record.mediaUrl) ??
    stringFromUnknown(record.output_video) ??
    stringFromUnknown(record.asset_url) ??
    stringFromUnknown(record.download_url) ??
    stringFromUnknown(record.image_url) ??
    stringFromUnknown(record.imageUrl) ??
    stringFromUnknown(record.src);
  const b64Json =
    stringFromUnknown(record.b64_json) ??
    stringFromUnknown(record.b64Json) ??
    stringFromUnknown(record.base64) ??
    (recordType.includes("image") || recordType.includes("video") || mediaType?.startsWith("image/") || mediaType?.startsWith("video/")
      ? stringFromUnknown(record.data)
      : undefined) ??
    (recordType.includes("image") || recordType.includes("video") ? stringFromUnknown(record.result) : undefined);
  const prompt =
    stringFromUnknown(record.revised_prompt) ??
    stringFromUnknown(record.revisedPrompt) ??
    stringFromUnknown(record.prompt);

  if (url) {
    return {
      kind: kindFromMediaHints(recordType, mediaType, url),
      url,
      ...(prompt ? { prompt } : {})
    };
  }

  if (b64Json) {
    const kind = kindFromMediaHints(recordType, mediaType, b64Json);
    return {
      kind,
      url: dataUrlFromBase64(b64Json, mediaType, kind),
      ...(prompt ? { prompt } : {})
    };
  }

  const nestedImageUrl =
    record.video ??
    record.video_url ??
    record.videoUrl ??
    record.media ??
    record.source ??
    record.image_url ??
    record.imageUrl ??
    record.image;
  if (nestedImageUrl && typeof nestedImageUrl === "object") {
    const nestedArtifact = artifactFromRecord(nestedImageUrl as Record<string, unknown>);
    return nestedArtifact && prompt && !nestedArtifact.prompt ? { ...nestedArtifact, prompt } : nestedArtifact;
  }

  return null;
}

function collectImageArtifacts(value: unknown, artifacts: GeneratedArtifact[] = [], depth = 0): GeneratedArtifact[] {
  if (depth > 6 || !value) {
    return artifacts;
  }

  if (typeof value === "string") {
    const trimmedValue = value.trim();
    if (/^(https?:\/\/|data:(?:image|video)\/)/i.test(trimmedValue)) {
      artifacts.push({
        kind: kindFromMediaHints("", undefined, trimmedValue),
        url: trimmedValue
      });
    }
    return artifacts;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectImageArtifacts(item, artifacts, depth + 1);
    }
    return artifacts;
  }

  if (typeof value !== "object") {
    return artifacts;
  }

  const record = value as Record<string, unknown>;
  const artifact = artifactFromRecord(record);
  if (artifact) {
    artifacts.push(artifact);
  }

  for (const key of [
    "data",
    "output",
    "outputs",
    "images",
    "image",
    "videos",
    "video",
    "media",
    "result",
    "artifact",
    "artifacts",
    "content",
    "source",
    "file",
    "files",
    "video_url",
    "videoUrl",
    "media_url",
    "mediaUrl",
    "output_video",
    "asset_url",
    "download_url",
    "image_url",
    "imageUrl"
  ]) {
    collectImageArtifacts(record[key], artifacts, depth + 1);
  }

  return artifacts;
}

function uniqueImageArtifacts(artifacts: GeneratedArtifact[]): GeneratedArtifact[] {
  const seen = new Set<string>();
  const uniqueArtifacts: GeneratedArtifact[] = [];

  for (const artifact of artifacts) {
    const key = `${artifact.kind}:${artifact.url}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    uniqueArtifacts.push(artifact);
  }

  return uniqueArtifacts;
}

function collectImageArtifactsFromText(text: string): GeneratedArtifact[] {
  const artifacts: GeneratedArtifact[] = [];

  try {
    collectImageArtifacts(JSON.parse(text) as unknown, artifacts);
  } catch {
    // Continue with Server-Sent Events framing below.
  }

  for (const line of text.split(/\r?\n/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine.startsWith("data:")) {
      continue;
    }

    const payload = trimmedLine.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") {
      continue;
    }

    try {
      collectImageArtifacts(JSON.parse(payload) as unknown, artifacts);
    } catch {
      // Ignore non-JSON event metadata from relays.
    }
  }

  for (const match of text.matchAll(/!\[[^\]]*]\(([^)\s]+)\)/g)) {
    const url = match[1]?.trim();
    if (url) {
      artifacts.push({ kind: kindFromMediaHints("", undefined, url), url });
    }
  }

  for (const match of text.matchAll(/```(?:svg|xml)?\s*([\s\S]*?<svg\b[\s\S]*?<\/svg>)\s*```/gi)) {
    const artifact = svgArtifactFromText(match[1] ?? "");
    if (artifact) {
      artifacts.push(artifact);
    }
  }

  for (const match of text.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)) {
    const artifact = svgArtifactFromText(match[0] ?? "");
    if (artifact) {
      artifacts.push(artifact);
    }
  }

  for (const match of text.matchAll(/(?:^|\n)\s*(?:Image|图片|图像|照片|image_url|imageUrl)\s*[:：]\s*((?:https?:\/\/|data:image\/)[^\s)]+)/gi)) {
    const url = match[1] ? trimTrailingUrlPunctuation(match[1].trim()) : "";
    if (url) {
      artifacts.push({ kind: "image", url });
    }
  }

  const labeledVideoPattern = new RegExp(
    "(?:^|\\n)\\s*(?:Video|视频|影片|video_url|videoUrl|media_url|mediaUrl)\\s*[:：]\\s*((?:https?:\\/\\/|data:video\\/)[^\\s)]+)",
    "gi"
  );
  for (const match of text.matchAll(labeledVideoPattern)) {
    const url = match[1] ? trimTrailingUrlPunctuation(match[1].trim()) : "";
    if (url) {
      artifacts.push({ kind: "video", url });
    }
  }

  return artifacts;
}

function imageToolResultsFromArtifacts(artifacts: GeneratedArtifact[], locale: AskAiRequest["locale"]): ToolContext[] {
  return artifacts.map((artifact, index) => {
    const prefix = artifact.kind === "video" ? "Video" : "Image";
    return {
      label: generatedArtifactLabel(artifact, locale, index + 1),
      content: [`${prefix}: ${artifact.url}`, artifact.prompt ? `Prompt: ${artifact.prompt}` : ""].filter(Boolean).join("\n")
    };
  });
}

async function callChatCompletionFallback(
  request: AskAiRequest,
  config: { baseUrl: string; model: string; apiKey?: string },
  toolContexts: ToolContext[],
  headers: Record<string, string>,
  fetchImpl: FetchLike
): Promise<AskAiResponse | null> {
  const response = await fetchImpl(chatCompletionsUrl(config.baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model,
      messages: [
        ...chatMessages(request, toolContexts),
        {
          role: "user",
          content: imageResponseInstruction(request.locale)
        }
      ],
      temperature: 0.7
    })
  });

  if (!response.ok) {
    return null;
  }

  const result = await readCompletionText(response, request.locale);
  const rawText =
    result.error === "invalid_provider_response"
      ? result.text ?? invalidJsonMessage(request.locale)
      : result.text ?? "AI service did not return displayable text.";
  return {
    text:
      rawText ||
      (request.locale === "en"
        ? "AI returned no displayable text."
        : "AI 服务没有返回可显示的文本。"),
    configured: true,
    model: config.model,
    error: result.error ?? (result.text ? undefined : "empty_response"),
    toolResults: [...toolContexts, ...(result.toolResults ?? [])],
  };
}

type ProviderErrorDetail = {
  message: string;
  type?: string;
  code?: string;
};

function stringFromUnknown(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function trimTrailingUrlPunctuation(value: string): string {
  return value.replace(/[;,.\uFF0C\u3002]+$/, "");
}

function providerErrorDetailFromJson(value: unknown): ProviderErrorDetail | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const record = source.error && typeof source.error === "object"
    ? source.error as Record<string, unknown> : source;
  const message = stringFromUnknown(record.message) ?? stringFromUnknown(record.error_description);
  if (!message) return null;
  return { message, type: stringFromUnknown(record.type), code: stringFromUnknown(record.code) };
}

function providerErrorMessageFromDetail(detail: ProviderErrorDetail): string {
  const metadata = [detail.type ? `type: ${detail.type}` : "", detail.code ? `code: ${detail.code}` : ""].filter(Boolean).join(", ");
  return metadata ? `${detail.message} (${metadata})` : detail.message;
}
function providerErrorResultText(detail: ProviderErrorDetail, locale: AskAiRequest["locale"]): string {
  const message = providerErrorMessageFromDetail(detail);
  return locale === "en" ? `AI service error: ${message}` : `AI 服务错误: ${message}`;
}
function providerErrorMessageFromBody(body: string, fallback = ""): string {
  try {
    const detail = providerErrorDetailFromJson(JSON.parse(body));
    if (detail) return providerErrorMessageFromDetail(detail);
  } catch { /* Some relays return plain text errors. */ }
  return body.trim() || fallback;
}
function providerErrorResponseText(status: number, statusText: string, body: string, locale: AskAiRequest["locale"]): string {
  const prefix = locale === "en" ? `AI service returned ${status}` : `AI 服务返回 ${status}`;
  if (status === 524) return locale === "en"
    ? `${prefix}: The relay origin timed out. Check the provider status or retry later.`
    : `${prefix}：中转站源站响应超时，请检查供应商状态或稍后重试。`;
  const message = providerErrorMessageFromBody(body, statusText);
  if (/<(?:!doctype|html|body)\b/i.test(message)) return `${prefix}: ${statusText || "provider_error"}`;
  if (/insufficient[ _](?:account[ _])?(?:balance|quota)|quota[ _]exceeded|余额不足|账户余额/i.test(message)) return locale === "en"
    ? `${prefix}: ${message}. The relay or upstream account has insufficient balance. Recharge the account or use an account with available quota.`
    : `${prefix}: ${message}。中转站或上游模型账户余额不足，请充值、切换 API Key 或选择有可用额度的服务商。`;
  if (/upstream auth(?:entication)? failed|upstream_error.*auth/i.test(message) || ([401, 403].includes(status) && /authentication/i.test(message))) return locale === "en"
    ? `${prefix}: ${message}. The relay accepted the request, but upstream model authentication failed. Check the API Key, model/channel availability or contact the relay administrator.`
    : `${prefix}: ${message}。中转站已收到请求，但上游模型认证失败，请检查 API Key、上游凭据和模型通道，或联系中转站管理员。`;
  return `${prefix}: ${message || "provider_error"}`;
}


function shouldFallbackImageGenerationToChat(status: number, body: string): boolean {
  const message = providerErrorMessageFromBody(body).toLowerCase();
  return status === 400 && (message.includes("requires an image model") || message.includes("not an image model") || message.includes("unsupported image model") || message.includes("invalid_request_error"));
}

function responseTextFromText(text: string): string | null {
  const trimmedText = text.trim();
  if (!trimmedText) {
    return null;
  }

  try {
    const json = JSON.parse(trimmedText) as unknown;
    const providerError = providerErrorDetailFromJson(json);
    return providerError ? providerErrorMessageFromDetail(providerError) : responseTextFromJson(json);
  } catch {
    // Continue with Server-Sent Events framing below.
  }

  const chunks: string[] = [];
  for (const line of trimmedText.split(/\r?\n/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine.startsWith("data:")) {
      continue;
    }

    const payload = trimmedLine.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") {
      continue;
    }

    try {
      const json = JSON.parse(payload) as unknown;
      const providerError = providerErrorDetailFromJson(json);
      const chunk = providerError ? providerErrorMessageFromDetail(providerError) : responseTextFromJson(json);
      if (chunk) {
        chunks.push(chunk);
      }
    } catch {
      // Ignore non-JSON event metadata from relays.
    }
  }

  return chunks.length > 0 ? chunks.join("") : null;
}

function invalidJsonMessage(locale: AskAiRequest["locale"]): string {
  if (locale === "en") {
    return "The model endpoint returned a web page instead of JSON. Check that Model URL points to an OpenAI-compatible API base URL, for example http://127.0.0.1:11434/v1, not the Jarvis preview page.";
  }

  return "模型地址返回的是网页而不是 JSON。请确认“模型地址”填写的是 OpenAI-compatible API 地址，例如 http://127.0.0.1:11434/v1，不要填 Jarvis 预览页面地址。";
}

function compactResponsePreview(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 1200);
}

function invalidProviderResponseMessage(
  locale: AskAiRequest["locale"],
  details: {
    status?: number;
    statusText?: string;
    contentType?: string;
    preview?: string;
  } = {}
): string {
  const lines = [invalidJsonMessage(locale)];
  const metadata = [
    typeof details.status === "number" ? `HTTP ${details.status}${details.statusText ? ` ${details.statusText}` : ""}` : "",
    details.contentType ? `Content-Type: ${details.contentType}` : ""
  ].filter(Boolean);

  if (metadata.length > 0) {
    lines.push("", locale === "en" ? "Upstream response:" : "上游响应：", metadata.join("\n"));
  }

  if (details.preview) {
    lines.push("", locale === "en" ? "Raw response preview:" : "原始响应片段：", details.preview);
  }

  return lines.join("\n");
}

async function responseTextPreview(response: Response, consumeFallback = false): Promise<string> {
  const clone = typeof response.clone === "function" ? response.clone() : null;
  if (clone) {
    return compactResponsePreview(await clone.text().catch(() => ""));
  }

  if (consumeFallback && typeof response.text === "function") {
    return compactResponsePreview(await response.text().catch(() => ""));
  }

  return "";
}

function invalidModelBaseUrlMessage(locale: AskAiRequest["locale"]): string {
  if (locale === "en") {
    return "The Model URL is pointing to the Jarvis preview page, not a model or relay API. Use an OpenAI-compatible relay URL such as https://relay.example.com/v1, a full chat completions endpoint with query parameters if your relay provides one, or a local endpoint such as http://127.0.0.1:11434/v1.";
  }

  return "模型地址当前指向的是 Jarvis 预览页面，不是模型或中转站 API。请填写 OpenAI-compatible 中转站地址，例如 https://relay.example.com/v1；如果中转站给的是完整接口，也可以填写带参数的 /chat/completions 地址；本地模型可填写 http://127.0.0.1:11434/v1。";
}

async function readCompletionText(
  response: Response,
  locale: AskAiRequest["locale"],
  onDelta?: (delta: string) => void
): Promise<{
  text: string | null;
  toolResults?: ToolContext[];
  error?: "empty_response" | "invalid_provider_response" | "provider_error";
}> {
  const contentType = response.headers?.get("content-type") ?? "";
  const normalizedContentType = contentType.toLowerCase();

  if (normalizedContentType.includes("event-stream")) {
    if (!response.body?.getReader) {
      const text = await response.text();
      const resultText = responseTextFromText(text);
      if (resultText) onDelta?.(resultText);
      const artifacts = uniqueImageArtifacts(collectImageArtifactsFromText(text));
      return {
        text: resultText ?? (artifacts.length > 0 ? generatedMediaText(artifacts, locale) : null),
        toolResults: imageToolResultsFromArtifacts(artifacts, locale)
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const rawLines: string[] = [];
    const artifacts: GeneratedArtifact[] = [];
    let buffer = "";
    let streamedText = "";
    let finalText: string | null = null;

    const consumeLine = (line: string): void => {
      const trimmedLine = line.trim();
      if (!trimmedLine.startsWith("data:")) return;
      const payload = trimmedLine.slice("data:".length).trim();
      if (!payload || payload === "[DONE]") return;
      rawLines.push(trimmedLine);
      try {
        const json = JSON.parse(payload) as unknown;
        collectImageArtifacts(json, artifacts);
        const delta = responseDeltaFromJson(json);
        if (delta) {
          streamedText += delta;
          onDelta?.(delta);
        } else {
          finalText = responseTextFromJson(json) ?? finalText;
        }
      } catch {
        // Ignore non-JSON event metadata from relays.
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) consumeLine(line);
      if (done) break;
    }
    if (buffer.trim()) consumeLine(buffer);

    const uniqueArtifacts = uniqueImageArtifacts(artifacts);
    return {
      text:
        streamedText ||
        finalText ||
        responseTextFromText(rawLines.join("\n")) ||
        (uniqueArtifacts.length > 0 ? generatedMediaText(uniqueArtifacts, locale) : null),
      toolResults: imageToolResultsFromArtifacts(uniqueArtifacts, locale)
    };
  }

  if (normalizedContentType.startsWith("image/")) {
    const dataUrl = `data:${imageMimeType(contentType)};base64,${base64FromArrayBuffer(await response.arrayBuffer())}`;

    return {
      text: generatedImageText(locale),
      toolResults: imageToolResultsFromArtifacts([{ kind: "image", url: dataUrl }], locale)
    };
  }

  if (normalizedContentType.startsWith("video/")) {
    const dataUrl = `data:${videoMimeType(contentType)};base64,${base64FromArrayBuffer(await response.arrayBuffer())}`;
    const artifact: GeneratedArtifact = { kind: "video", url: dataUrl };

    return {
      text: generatedMediaText([artifact], locale),
      toolResults: imageToolResultsFromArtifacts([artifact], locale)
    };
  }

  if (contentType && !normalizedContentType.includes("json")) {
    const body = await responseTextPreview(response, true);
    return {
      text: invalidProviderResponseMessage(locale, {
        status: response.status,
        statusText: response.statusText,
        contentType,
        preview: compactResponsePreview(body)
      }),
      error: "invalid_provider_response"
    };
  }

  const rawPreview = await responseTextPreview(response);
  try {
    const json = (await response.json()) as unknown;
    const providerError = providerErrorDetailFromJson(json);
    if (providerError) {
      return {
        text: providerErrorResultText(providerError, locale),
        error: "provider_error"
      };
    }

    const artifacts = uniqueImageArtifacts(collectImageArtifacts(json));
    const text = responseTextFromJson(json);
    const textArtifacts = text ? uniqueImageArtifacts(collectImageArtifactsFromText(text)) : [];
    const allArtifacts = uniqueImageArtifacts([...artifacts, ...textArtifacts]);
    if (allArtifacts.length > 0) {
      return {
        text: text ?? generatedMediaText(allArtifacts, locale),
        toolResults: imageToolResultsFromArtifacts(allArtifacts, locale)
      };
    }

    return {
      text
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return {
        text: invalidProviderResponseMessage(locale, {
          status: response.status,
          statusText: response.statusText,
          contentType,
          preview: rawPreview
        }),
        error: "invalid_provider_response"
      };
    }

    throw error;
  }
}

export async function askConfiguredModel(
  request: AskAiRequest,
  options: {
    env?: LlmEnvironment;
    fetchImpl?: FetchLike;
    onDelta?: (delta: string) => void;
    timeoutMs?: number;
  } = {}
): Promise<AskAiResponse> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = configuredModel(env, request.config);
  const isImageRequest = isImageGenerationRequest(request.message);
  const useImageEndpoint = shouldUseImageGenerationEndpoint(request.message, config.model);
  const imageOptions = normalizeImageGenerationOptions(request.imageOptions);
  const imageTools = responsesImageTools(request.message, imageOptions);
  const useResponsesEndpoint =
    !useImageEndpoint && shouldUseResponsesApi(config.model, config.baseUrl, Boolean(imageTools));

  if (isDedicatedImageGenerationModel(config.model) && !isImageRequest) {
    return {
      text: modelCapabilityMismatchMessage(request.locale),
      configured: Boolean(config.baseUrl && config.model),
      model: config.model,
      error: "model_capability_mismatch"
    };
  }

  const toolContexts = request.skipToolContexts ? [] : await gatherToolContexts(request, fetchImpl);

  if (!config.baseUrl || !config.model) {
    return {
      text: setupMessage(request.locale),
      configured: false,
      toolResults: toolContexts
    };
  }

  if (isJarvisPreviewUrl(config.baseUrl)) {
    return {
      text: invalidModelBaseUrlMessage(request.locale),
      configured: true,
      model: config.model,
      error: "invalid_model_base_url",
      toolResults: toolContexts
    };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };

  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const abortController = new AbortController();
  const timeoutMs = options.timeoutMs ?? 120_000;
  const timeoutSeconds = Math.max(1, Math.ceil(timeoutMs / 1_000));
  const timeout = setTimeout(() => abortController.abort(), timeoutMs);
  try {
    const response = await fetchImpl(useImageEndpoint ? imageGenerationsUrl(config.baseUrl) : useResponsesEndpoint ? responsesUrl(config.baseUrl) : chatCompletionsUrl(config.baseUrl), {
      method: "POST",
      headers,
      signal: abortController.signal,
      body: JSON.stringify(
        useImageEndpoint
          ? {
              model: config.model,
              prompt: request.message,
              n: imageOptions.count,
              size: imageOptions.size,
              ...(imageOptions.quality !== "auto" ? { quality: imageOptions.quality } : {}),
              output_format: imageOptions.outputFormat
            }
          : useResponsesEndpoint
            ? {
                model: config.model,
                input: responsesInputText(request, toolContexts),
                stream: true,
                ...(imageTools ? { tools: imageTools } : {})
              }
          : {
              model: config.model,
              messages: isImageRequest
                ? [
                    ...chatMessages(request, toolContexts),
                    {
                      role: "user",
                      content: imageResponseInstruction(request.locale)
                    }
                  ]
                : chatMessages(request, toolContexts),
              temperature: 0.7,
              stream: true
            }
      )
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (isImageRequest && shouldFallbackImageGenerationToChat(response.status, body)) {
        const fallback = await callChatCompletionFallback(
          request,
          {
            baseUrl: config.baseUrl,
            model: config.model,
            apiKey: config.apiKey
          },
          toolContexts,
          headers,
          fetchImpl
        );

        if (fallback) {
          return fallback;
        }
      }

      return {
        text: providerErrorResponseText(response.status, response.statusText, body, request.locale),
        configured: true,
        model: config.model,
        error: "provider_error",
        toolResults: toolContexts
      };
    }

    const result = await readCompletionText(response, request.locale, options.onDelta);
    const rawText =
      result.error === "invalid_provider_response"
        ? result.text ?? invalidJsonMessage(request.locale)
        : result.text ?? "AI 服务没有返回可显示的文本。";
    const text =
      rawText ||
      (request.locale === "en"
        ? "AI returned no displayable text."
        : "AI 服务没有返回可显示的文本。");

    return {
      text,
      configured: true,
      model: config.model,
      error: result.error ?? (result.text ? undefined : "empty_response"),
      toolResults: [...toolContexts, ...(result.toolResults ?? [])]
    };
  } catch (error) {
    const timedOut = abortController.signal.aborted;
    return {
      text: timedOut
        ? request.locale === "en"
          ? `The model request timed out after ${timeoutSeconds} seconds. Check the provider or retry.`
          : `模型请求等待超过 ${timeoutSeconds} 秒，已自动结束。请检查中转站状态或重试。`
        : `AI 服务连接失败：${error instanceof Error ? error.message : String(error)}`,
      configured: true,
      model: config.model,
      error: timedOut ? "timeout_error" : "network_error",
      toolResults: toolContexts
    };
  } finally {
    clearTimeout(timeout);
  }
}
