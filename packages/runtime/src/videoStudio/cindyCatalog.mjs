// packages/model-providers/src/copilotAccountUrl.ts
function parseCopilotAccountUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return void 0;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password || !/^api\.(?:(?:individual|business|enterprise)\.)?githubcopilot\.com$/.test(url.hostname)) return void 0;
  return url;
}

// packages/model-providers/src/modelSource.ts
var text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
function discoveredMagpieSource(record) {
  if (!text(record.magpie_label, 4096) || !text(record.owned_by, 256)) return void 0;
  return {
    kind: "magpie",
    providerId: record.owned_by,
    label: record.magpie_label,
    ...text(record.display_name, 1024) ? { discoveredName: record.display_name } : {}
  };
}

// packages/model-providers/src/modelAccessBean.ts
var MODEL_NATIVE_APIS = [
  "anthropic-messages",
  "openai-responses",
  "openai-completions",
  "google-generative-ai",
  "openai-images",
  "openai-videos",
  "xai-videos",
  "openai-audio-speech",
  "openai-audio-transcriptions",
  "openai-realtime",
  "openai-embeddings"
];

// packages/model-providers/src/modelMetadataLayers.ts
var inheritedContextWindow = Symbol("inheritedContextWindow");
var MODEL_METADATA_FIELDS = [
  "nativeApi",
  "mode",
  "modalities",
  "officialDocs",
  "name",
  "description",
  "group",
  "contextWindow",
  "contextWindowMax",
  "maxOutputTokens",
  "efforts",
  "defaultEffort",
  "supportsFastMode",
  "supportsImageInput",
  "supportsToolCalls",
  "supportsReasoning",
  "reasoningOffEffort",
  "reasoningRequired"
];
var efforts = /* @__PURE__ */ new Set([
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra"
]);
function validModelMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, v]) => {
    if (!MODEL_METADATA_FIELDS.includes(key))
      return false;
    if (key === "nativeApi") return v === null || MODEL_NATIVE_APIS.includes(v);
    if (key === "mode")
      return typeof v === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(v);
    if (key === "modalities") {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const m = v;
      return Object.keys(m).every((k) => k === "input" || k === "output") && [m.input, m.output].every(
        (list) => Array.isArray(list) && list.length <= 16 && list.every(
          (item) => typeof item === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(item)
        ) && new Set(list).size === list.length
      );
    }
    if (key === "officialDocs") {
      if (typeof v !== "string" || v.length > 2048) return false;
      try {
        const url = new URL(v);
        return url.protocol === "https:" && !url.username && !url.password;
      } catch {
        return false;
      }
    }
    if (["name", "description", "group"].includes(key)) {
      const maxLength = key === "name" ? 256 : key === "group" ? 128 : 2e3;
      return typeof v === "string" && v.trim().length > 0 && v.length <= maxLength;
    }
    if (["contextWindow", "contextWindowMax", "maxOutputTokens"].includes(key))
      return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
    if (key === "efforts")
      return Array.isArray(v) && v.every((e) => efforts.has(e)) && new Set(v).size === v.length;
    if (key === "reasoningOffEffort") return v === "none";
    if (key === "defaultEffort") return v === null || efforts.has(v);
    return typeof v === "boolean";
  });
}
function pickModelMetadata(value) {
  const result = {};
  for (const key of MODEL_METADATA_FIELDS) {
    const v = value?.[key];
    if (v !== void 0 && validModelMetadata({ [key]: v })) result[key] = v;
  }
  return result;
}

// packages/model-providers/src/modelDiscovery.ts
function copilotModelsUrl(value) {
  const url = parseCopilotAccountUrl(value);
  if (!url || !/^\/(?:v1\/?|(?:v1\/)?models\/?)?$/.test(url.pathname)) return void 0;
  url.pathname = "/models";
  return url;
}
function copilotEndpointApi(endpoints) {
  if (!Array.isArray(endpoints)) return void 0;
  if (endpoints.includes("/responses")) return "openai-responses";
  if (endpoints.length === 1) {
    if (endpoints[0] === "/chat/completions") return "openai-completions";
    if (endpoints[0] === "/v1/messages") return "anthropic-messages";
  }
  return null;
}
function isOpenRouterModelsUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === "https://openrouter.ai" && url.pathname.replace(/\/+$/, "") === "/api/v1/models";
  } catch {
    return false;
  }
}
function isOpenHubsModelsUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === "https://openhubs.zhidemai.com" && url.pathname.replace(/\/+$/, "") === "/v1/models" && !url.search && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}
function openCodeModelsChannel(value) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.origin !== "https://opencode.ai") return;
    const path = url.pathname.replace(/\/+$/, "");
    if (path === "/zen/go/v1/models" || path === "/inference/go/v1/models") return "go";
    if (path === "/zen/v1/models" || path === "/inference/v1/models") return "zen";
  } catch {
    return void 0;
  }
}
function openCodeModalities(value, declaredImageInput) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const normalize = (list) => {
    if (!Array.isArray(list) || list.length > 16 || !list.every((item) => typeof item === "string")) return list;
    return [...new Set(list.flatMap((item) => {
      const mime = /^(image|audio|video)\/[a-z0-9.+-]+$/.exec(item);
      if (mime) return [mime[1]];
      return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(item) ? [] : [item];
    }))];
  };
  const record = value;
  const input = normalize(record.input);
  return {
    ...record,
    // Keep every consumer consistent with the winning explicit capability flag.
    input: declaredImageInput === false && Array.isArray(input) ? input.filter((modality) => modality !== "image") : input,
    output: normalize(record.output)
  };
}
function contextTokens(value, truncate = false) {
  if (typeof value === "string") {
    const text2 = value.trim();
    if (!/^\d+$/.test(text2)) return void 0;
    value = Number(text2);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return void 0;
  const tokens = truncate ? Math.floor(value) : value;
  return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : void 0;
}
function declaredReasoningEfforts(value, key) {
  if (!Array.isArray(value)) return void 0;
  const levels = value.map(
    (level) => typeof level === "string" ? level : level && typeof level === "object" ? level[key] : void 0
  );
  return pickModelMetadata({ efforts: [...new Set(levels.filter((level) => level !== "none"))] }).efforts;
}
function parseModelsListResponse(json, sourceUrl) {
  if (sourceUrl && isOpenHubsModelsUrl(sourceUrl)) {
    if (!json || typeof json !== "object" || Array.isArray(json)) return null;
    const response = json;
    if (!Array.isArray(response.data) || response.error != null || response.error_code !== void 0 && response.error_code !== 0) return null;
    if (response.data.some((model) => !model || typeof model !== "object" || typeof model.id !== "string" || !model.id.trim())) return null;
  }
  const list = (() => {
    if (Array.isArray(json)) return json;
    if (!json || typeof json !== "object") return null;
    const o = json;
    if (Array.isArray(o.data)) return o.data;
    if (Array.isArray(o.models)) return o.models;
    return null;
  })();
  if (!list) return null;
  const glmModels = /^https:\/\/open\.bigmodel\.cn\/api\/paas\/v4\/models\/?(?:\?[^#]*)?$/.test(sourceUrl ?? "");
  const copilot = sourceUrl && copilotModelsUrl(sourceUrl);
  const magpieCatalog = list.some((item) => !!item && typeof item === "object" && !!discoveredMagpieSource(item));
  const openCode = openCodeModelsChannel(sourceUrl);
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of list) {
    const generationMethods = item && typeof item === "object" ? item.supportedGenerationMethods : void 0;
    const google = item && typeof item === "object" && typeof item.name === "string" && item.name.startsWith("models/") && Array.isArray(generationMethods) && generationMethods.includes("generateContent") ? item : void 0;
    const id = typeof item === "string" ? item : item && typeof item === "object" ? typeof item.id === "string" ? item.id : typeof item.slug === "string" ? item.slug : typeof item.key === "string" ? item.key : typeof item.model_name === "string" ? item.model_name : typeof item.model_id === "string" ? item.model_id : google ? google.name.slice("models/".length) : null : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rec = item && typeof item === "object" ? item : null;
    const name = google && typeof google.displayName === "string" ? google.displayName : rec && typeof rec.display_name === "string" && rec.display_name.length > 0 ? rec.display_name : rec && typeof rec.name === "string" && rec.name.length > 0 ? rec.name : id;
    const nestedLimits = pickModelMetadata({
      contextWindow: contextTokens(rec?.limit?.context),
      maxOutputTokens: rec?.limit?.output
    });
    const rawWindow = rec ? [
      rec.context_length,
      rec.context_window,
      rec.max_context_length,
      rec.max_input_tokens,
      google?.inputTokenLimit
    ].map((value) => contextTokens(value, true)).find((value) => value !== void 0) : void 0;
    const record = item && typeof item === "object" ? item : {};
    const info = record.model_info && typeof record.model_info === "object" ? record.model_info : {};
    const capabilities = record.capabilities && typeof record.capabilities === "object" ? record.capabilities : {};
    const goReasoning = openCode === "go" ? capabilities.reasoning : void 0;
    const goEfforts = goReasoning?.supported === false ? [] : goReasoning?.supported === true && Array.isArray(goReasoning.effort) && goReasoning.effort.every((level) => typeof level === "string") ? declaredReasoningEfforts(goReasoning.effort, "effort") : void 0;
    const architecture = record.architecture;
    const reasoning = record.reasoning;
    const rawDefault = reasoning?.defaultEffort !== void 0 ? reasoning.defaultEffort : reasoning?.default_effort !== void 0 ? reasoning.default_effort : record.default_effort !== void 0 ? record.default_effort : record.default_reasoning_level !== void 0 ? record.default_reasoning_level : record.reasoningEffort;
    const rawModalities = record.modalities ?? (Array.isArray(architecture?.input_modalities) && Array.isArray(architecture?.output_modalities) ? { input: architecture.input_modalities, output: architecture.output_modalities } : void 0);
    const declaredImageInput = record.supports_image_input ?? info.supports_vision ?? capabilities.vision;
    const modalities = openCode ? openCodeModalities(rawModalities, declaredImageInput) : rawModalities;
    const inputModalities = modalities?.input ?? record.input_modalities;
    const contextWindowMax = contextTokens(record.max_context_window ?? record.contextWindowMax);
    const serviceTiers = record.service_tiers;
    const additionalSpeedTiers = record.additional_speed_tiers;
    const declaredSpeedTiers = [
      ...Array.isArray(serviceTiers) ? serviceTiers.map((tier) => tier?.id) : [],
      ...Array.isArray(additionalSpeedTiers) ? additionalSpeedTiers : []
    ];
    const isVercel = sourceUrl !== void 0 && (() => {
      try {
        const url = new URL(sourceUrl);
        return url.origin === "https://ai-gateway.vercel.sh" && url.pathname.replace(/\/+$/, "") === "/v1/models";
      } catch {
        return false;
      }
    })();
    if (isVercel && record.type !== void 0 && record.type !== "language") continue;
    const elevenLabsMode = record.model_id === id && typeof record.can_do_text_to_speech === "boolean" ? record.can_do_text_to_speech ? "audio_speech" : "other" : void 0;
    const openRouterSpeech = sourceUrl !== void 0 && isOpenRouterModelsUrl(sourceUrl) && Array.isArray(architecture?.output_modalities) && architecture.output_modalities.includes("speech");
    const copilotApi = copilot ? copilotEndpointApi(record.supported_endpoints) : void 0;
    const glmRealtime = glmModels && id === "glm-realtime-flash";
    const discoveredMetadata = { ...nestedLimits, ...pickModelMetadata(record), ...pickModelMetadata({
      nativeApi: record.nativeApi !== void 0 ? record.nativeApi : record.native_api !== void 0 ? record.native_api : copilotApi,
      ...[rec?.display_name, rec?.name, google?.displayName].some(
        (value) => typeof value === "string" && value.trim().length > 0
      ) ? { name } : {},
      mode: record.mode ?? info.mode ?? (glmRealtime ? "realtime" : void 0) ?? elevenLabsMode ?? (openRouterSpeech ? "audio_speech" : void 0) ?? (isVercel && record.type === "language" ? "chat" : isVercel ? record.type : void 0),
      modalities: modalities ?? (glmRealtime && (record.mode ?? info.mode ?? "realtime") === "realtime" ? { input: ["audio", "text"], output: ["audio", "text"] } : void 0),
      officialDocs: record.officialDocs,
      description: record.description,
      group: record.group,
      contextWindow: rawWindow ?? contextTokens(info.max_input_tokens) ?? contextTokens(record.contextWindow),
      contextWindowMax,
      maxOutputTokens: record.max_output_tokens ?? info.max_output_tokens ?? google?.outputTokenLimit ?? record.maxOutputTokens ?? (isVercel ? record.max_tokens : void 0) ?? record.top_provider?.max_completion_tokens,
      supportsReasoning: goReasoning?.supported,
      reasoningOffEffort: goReasoning?.supported === true && goEfforts !== void 0 && Array.isArray(goReasoning.effort) && goReasoning.effort.includes("none") ? "none" : void 0,
      efforts: goEfforts ?? reasoning?.supportedEfforts ?? (Array.isArray(reasoning?.supported_efforts) ? reasoning.supported_efforts.filter((value) => value !== "none") : void 0) ?? record.supported_efforts ?? declaredReasoningEfforts(record.supported_reasoning_levels, "effort") ?? (record.supportsReasoningEffort === false ? [] : declaredReasoningEfforts(record.reasoningEfforts, "value")) ?? (isVercel && Array.isArray(record.reasoning_options) ? record.reasoning_options.find((option) => option && typeof option === "object" && option.type === "effort")?.values : void 0) ?? // Parameter inventories can be incomplete; absence is not a denial.
      (record.reasoning === false || info.supports_reasoning === false ? [] : void 0),
      supportsToolCalls: Array.isArray(record.supported_parameters) ? record.supported_parameters.includes("tools") : info.supports_function_calling ?? capabilities.trained_for_tool_use,
      reasoningRequired: reasoning?.required ?? reasoning?.mandatory,
      defaultEffort: rawDefault === "none" ? null : rawDefault,
      supportsFastMode: record.supports_fast_mode ?? record.supportsServiceTier ?? (Array.isArray(serviceTiers) && serviceTiers.every((tier) => tier && typeof tier === "object" && typeof tier.id === "string") ? declaredSpeedTiers.some((tier) => tier === "priority" || tier === "fast") : Array.isArray(additionalSpeedTiers) ? additionalSpeedTiers.includes("fast") : void 0),
      supportsImageInput: declaredImageInput ?? (Array.isArray(inputModalities) && inputModalities.every((value) => typeof value === "string") ? inputModalities.includes("image") : void 0)
    }) };
    if (discoveredMetadata.contextWindowMax !== void 0 && discoveredMetadata.contextWindow !== void 0 && discoveredMetadata.contextWindowMax < discoveredMetadata.contextWindow) {
      delete discoveredMetadata.contextWindowMax;
    }
    const rawPricing = record.pricing && typeof record.pricing === "object" && !Array.isArray(record.pricing) ? record.pricing : void 0;
    const prices = !openRouterSpeech && (magpieCatalog || sourceUrl && (isOpenRouterModelsUrl(sourceUrl) || isVercel && record.type === "language")) ? rawPricing : void 0;
    const discoveredCost = Object.fromEntries(
      (isVercel ? [
        ["input", "input"],
        ["output", "output"],
        ["input_cache_read", "cacheRead"],
        ["input_cache_write", "cacheWrite"]
      ] : [
        ["prompt", "input"],
        ["completion", "output"],
        ["input_cache_read", "cacheRead"],
        ["input_cache_write", "cacheWrite"]
      ]).flatMap(([source, target]) => {
        const raw = prices?.[source];
        if ((typeof raw !== "string" || raw.trim() === "") && typeof raw !== "number")
          return [];
        const amount = Number(raw) * 1e6;
        return Number.isFinite(amount) && amount >= 0 ? [[target, amount]] : [];
      })
    );
    const discoveredSource = discoveredMagpieSource(record);
    out.push({
      id,
      ...discoveredSource ? { discoveredSource } : {},
      ...magpieCatalog ? { opaqueModelId: true } : {},
      ...Array.isArray(serviceTiers) || Array.isArray(additionalSpeedTiers) ? { supportsUltrafastMode: declaredSpeedTiers.includes("ultrafast") } : {},
      discoveredMetadata,
      ...Object.keys(discoveredCost).length ? { discoveredCost } : {},
      name,
      ...discoveredMetadata.contextWindow !== void 0 ? { contextWindow: discoveredMetadata.contextWindow } : {}
    });
  }
  return out;
}

// packages/model-providers/src/classification.ts
var CHATGPT_MODEL_PREFIX = "chatgpt/";
var XAI_MODEL_PREFIX = "xai/";
var CODEX_GATEWAY_WIRE_PREFIXES = ["openai-codex/", "codex/"];
function isCodexGatewayWireModel(model) {
  const id = model?.trim().toLowerCase() ?? "";
  return CODEX_GATEWAY_WIRE_PREFIXES.some(
    (prefix) => id.startsWith(prefix) && id.length > prefix.length
  );
}
var CATEGORY_ORDER = [
  "anthropic",
  "gpt-budget",
  "gpt",
  "grok",
  "google",
  "china",
  "ungrouped",
  "image",
  "video",
  "audio",
  "tts",
  "stt",
  "realtime",
  "embedding",
  "decision",
  "rerank",
  "compression",
  "other"
];
var CHAT_VENDOR_CATEGORIES = /* @__PURE__ */ new Set([
  "anthropic",
  "gpt",
  "gpt-budget",
  "grok",
  "google",
  "china",
  // 认不出厂商 ≠ 不能对话:兜底组必须留在这里,否则「mode 还没覆盖到、但已经在正常
  // 工作的网关聊天模型」会整批从 availableModels 消失。
  "ungrouped"
]);
var CHAT_VENDOR_CATEGORY_ORDER = CATEGORY_ORDER.filter(
  (c) => CHAT_VENDOR_CATEGORIES.has(c)
);
var CHAT_CAPABLE_MODES = /* @__PURE__ */ new Set(["chat", "responses"]);
function stripNamespace(id) {
  const idx = id.lastIndexOf("/");
  return idx === -1 ? id : id.slice(idx + 1);
}
function categorize(rawId) {
  const id = rawId.toLowerCase();
  if (id.startsWith("claude-") || stripNamespace(id).startsWith("claude-")) return "anthropic";
  if (/embedding/.test(id) || id.startsWith("voyage/") || id.startsWith("embed-") || stripNamespace(id).startsWith("embed-"))
    return "embedding";
  if (/image/.test(id) || id.startsWith("dall-e") || stripNamespace(id).startsWith("dall-e"))
    return "image";
  if (/seedance|happyhorse|-t2v|-i2v|-r2v/.test(id) || /^sora|^veo-/.test(id) || /^sora|^veo-/.test(stripNamespace(id)))
    return "video";
  if (id === "ai-gateway-doc") return "compression";
  if (/moderation/.test(id)) return "other";
  if (/rerank/.test(id)) return "rerank";
  const LEGACY_COMPLETION_RE = /^(babbage-002|davinci-002|gpt-3\.5-turbo-instruct|text-davinci-\d{3}|text-curie-001|text-babbage-001|text-ada-001|code-davinci-002)$/;
  if (LEGACY_COMPLETION_RE.test(id) || LEGACY_COMPLETION_RE.test(stripNamespace(id)))
    return "other";
  if (id.startsWith("elevenlabs/scribe") || /transcribe|whisper|asr/.test(id)) return "stt";
  if (id.startsWith("elevenlabs/eleven") || /speech|tts/.test(id)) return "tts";
  if (/^gpt-realtime|^gpt-4o-realtime/.test(id) || /^gpt-realtime|^gpt-4o-realtime/.test(stripNamespace(id)) || /gemini-omni/.test(id))
    return "realtime";
  if (isCodexGatewayWireModel(id)) return "gpt-budget";
  if (id.startsWith("gpt-") || id.startsWith(CHATGPT_MODEL_PREFIX) || stripNamespace(id).startsWith("gpt-"))
    return "gpt";
  if (id.startsWith(XAI_MODEL_PREFIX) || id.startsWith("x-ai/") || id.startsWith("grok") || stripNamespace(id).startsWith("grok"))
    return "grok";
  if (id.startsWith("gemini-") || stripNamespace(id).startsWith("gemini-")) return "google";
  return "ungrouped";
}
var KNOWN_CATEGORIES = new Set(CATEGORY_ORDER);
function isChatEligible(model) {
  if (model.mode !== void 0) return CHAT_CAPABLE_MODES.has(model.mode);
  const group = model.group;
  if (group && KNOWN_CATEGORIES.has(group) && !CHAT_VENDOR_CATEGORIES.has(group)) {
    return false;
  }
  return CHAT_VENDOR_CATEGORIES.has(categorize(model.id));
}
function isAgentSelectableModel(model, opts) {
  if (model.mode !== void 0) return isChatEligible(model);
  if (opts?.userProvider === true && model.group && !KNOWN_CATEGORIES.has(model.group)) {
    return true;
  }
  return isChatEligible(model);
}
function isModelSelectableForNewRoute(model, opts) {
  return model.disabled !== true && model.status !== "retired" && model.availability !== "requires_payment" && isAgentSelectableModel(model, opts);
}
export {
  isModelSelectableForNewRoute,
  parseModelsListResponse
};
