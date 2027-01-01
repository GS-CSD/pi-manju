import {buildLiblibRequest,createLiblibManifest,LIBLIB_BASE,LIBLIB_MODELS} from './liblib';
import { buildViduRequest, createViduManifest, VIDU_BASE_URL, VIDU_MODELS } from './vidu';
import { buildKlingRequest, createKlingManifest, KLING_BASE_URL, KLING_MODELS } from './kling';
import { acceptsShotFrame, videoDurations } from './videoDuration';
import { cindyProviderPresets } from './cindyProviderPresets';
import { buildJimengRequest, createJimengManifest, createJimengProviderManifest, JIMENG_MODELS, JIMENG_BASE_URL, JIMENG_IMAGE_MODELS, JIMENG_VIDEO_MODELS } from "./jimeng";
import { seedreamOptions } from './seedream';
import { buildAi778Request, createAi778Manifest, AI778_API_BASE } from "./ai778";
import type { JsonObject, JsonValue } from "./model";
import { PROVIDER_MANIFEST_SCHEMA_VERSION, type ProviderManifest, type ProviderOperation } from "./providerModel";
import { isPrivateProviderHostname } from "./providerUrl";
import { buildSeedanceRequest, createSeedanceProviderManifest, SEEDANCE_BASE_URL } from "./seedance";
import { createOpenAiCompatibleProviderManifest } from "./providerSchema";

type Adapter = NonNullable<ProviderOperation["requestAdapter"]>;
const states = { queued: ["queued"], running: ["running"], succeeded: ["succeeded"], failed: ["failed", "expired"], cancelled: ["cancelled"] };

function manifest(id: string, title: string, capability: ProviderOperation["capability"], adapter: Adapter, path: string, hints: string[], outputPaths: string[]): ProviderManifest {
  return {
    schemaVersion: PROVIDER_MANIFEST_SCHEMA_VERSION, id, title, version: 1, status: "approved",
    metadataCapabilityMaps: [], capabilityRules: [{ capability, remoteIdIncludes: hints, operationId: capability }],
    operations: { [capability]: { id: capability, capability, method: "POST", path, requestKind: "json", responseKind: "json", requestAdapter: adapter, jobMapping: { outputPaths } } }
  };
}

export function createSeedreamProviderManifest(): ProviderManifest {
  const result = manifest("volcengine-seedream", "火山方舟 · Seedream 图片", "image.generate", "seedream-image", "images/generations", ["seedream"], ["data.*.url"]);
  result.modelDiscovery = { method: "GET", pathCandidates: ["models"], resultPath: "data", idPath: "id" };
  return result;
}

export function createMiniMaxH3ProviderManifest(): ProviderManifest {
  const result = manifest("minimax-h3", "MiniMax · H3 视频", "video.generate", "minimax-h3", "v2/video_generation", ["minimax-h3"], []);
  result.operations["video.generate"].jobMapping = { taskIdPath: "task_id", outputPaths: [], pollOperationId: "video.poll" };
  result.operations["video.poll"] = {
    id: "video.poll", capability: "video.generate", method: "GET", path: "v2/query/video_generation/{taskId}", requestKind: "json", responseKind: "json",
    jobMapping: { statusPath: "status", outputPaths: ["content.url"], statusMap: states, errorPath: "error.message" }
  };
  return result;
}

export function createMiniMaxTtsProviderManifest(): ProviderManifest {
  const result = manifest("minimax-tts", "MiniMax · 语音合成", "audio.tts", "minimax-tts", "v1/t2a_v2", ["speech-"], ["data.audio"]);
  result.operations["audio.tts"].jobMapping = { outputPaths: ["data.audio"], statusPath: "base_resp.status_code", statusMap: { succeeded: ["0"] } };
  return result;
}

export function createMiniMaxImageProviderManifest(): ProviderManifest {
  const result = manifest("minimax-image", "MiniMax · 图片生成", "image.generate", "minimax-image", "v1/image_generation", ["image-01"], ["data.image_urls.*"]);
  result.operations["image.generate"].jobMapping = { outputPaths: ["data.image_urls.*"], statusPath: "base_resp.status_code", statusMap: { succeeded: ["0"] }, errorPath: "base_resp.status_msg" };
  return result;
}

export function createWan27ProviderManifest(mode: "t2v" | "i2v"): ProviderManifest {
  const result = manifest(`dashscope-wan27-${mode}`, `通义万相 2.7 · ${mode === "t2v" ? "文生视频" : "图生视频"}`, "video.generate", `wan27-${mode}`, "api/v1/services/aigc/video-generation/video-synthesis", [`wan2.7-${mode}`], []);
  const mapping = { taskIdPath: "output.task_id", statusPath: "output.task_status", outputPaths: ["output.video_url"], statusMap: { queued: ["PENDING"], running: ["RUNNING"], succeeded: ["SUCCEEDED"], failed: ["FAILED", "UNKNOWN"], cancelled: ["CANCELED"] } };
  result.operations["video.generate"].jobMapping = { ...mapping, pollOperationId: "video.poll" };
  result.operations["video.poll"] = { id: "video.poll", capability: "video.generate", method: "GET", path: "api/v1/tasks/{taskId}", requestKind: "json", responseKind: "json", jobMapping: mapping };
  return result;
}

export function createDeepSeekTextManifest(): ProviderManifest {
  return {schemaVersion:PROVIDER_MANIFEST_SCHEMA_VERSION,id:'deepseek-official-text',title:'DeepSeek 官方文本',version:1,status:'approved',modelDiscovery:{method:'GET',pathCandidates:['models'],resultPath:'data',idPath:'id'},metadataCapabilityMaps:[],capabilityRules:[{capability:'chat.completions',remoteIdIncludes:['deepseek-'],operationId:'chat.completions'}],operations:{'chat.completions':{id:'chat.completions',capability:'chat.completions',method:'POST',path:'chat/completions',requestKind:'json',responseKind:'json',jobMapping:{outputPaths:[]}}}};
}

export type MediaProviderTemplate = {
  id: string;
  label: string;
  category: "官方渠道" | "兼容接口";
  official: boolean;
  legacy?: boolean;
  baseUrl: string;
  authMode: "api-key" | "volcengine-ak-sk" | "liblib-ak-sk";
  defaultDiscoveryMode: "remote" | "manual";
  agentProtocol?: "openai-responses" | "openai-completions" | "anthropic-messages";
  defaultModelIds?: readonly string[];
  createManifest: () => ProviderManifest;
  notice?: string;
  hint: string;
};

export type MediaProviderCatalogPolicy = {
  source: 'remote' | 'preset';
  refreshable: boolean;
  accountAccessVerified: false;
  manualSupplement: 'manual-mode' | 'adapter-limited';
  notice: string;
};

/** Discovery policy, not a declaration of models enabled for an account. */
export function mediaProviderCatalogPolicy(template: MediaProviderTemplate): MediaProviderCatalogPolicy {
  const remote = template.defaultDiscoveryMode === 'remote';
  return {source: remote ? 'remote' : 'preset', refreshable: remote, accountAccessVerified: false,
    manualSupplement: ['liblibai', 'vidu', 'kling', 'jimeng', 'jimeng-image', 'jimeng-video'].includes(template.id) ? 'adapter-limited' : 'manual-mode',
    notice: remote ? '从当前连接读取目录；返回型号不代表已验证能力或获准执行。'
      : '手动/预设目录，不是账号已开通清单。请按平台权限核对；新增型号仍受当前适配器限制。'};
}

// Add channels here; the renderer and local provider catalog consume this same registry.
export const MEDIA_PROVIDER_PRESETS: MediaProviderTemplate[] = [
  { id: "deepseek-text", label: "DeepSeek 官方 · 文本", category: "官方渠道", official: true, baseUrl: "https://api.deepseek.com", authMode: "api-key", defaultDiscoveryMode: "remote", createManifest: createDeepSeekTextManifest, hint: "此连接同时供 DSH Agent 使用。仅用于文本，不生成图片或视频。" },
  { id:'liblibai',label:'LibTV · LiblibAI',category:'官方渠道',official:true,baseUrl:LIBLIB_BASE,authMode:'liblib-ak-sk',
    defaultDiscoveryMode:'manual',defaultModelIds:Object.keys(LIBLIB_MODELS),createManifest:createLiblibManifest,
    notice:'请使用 LiblibAI 开放平台的 AccessKey 和 SecretKey。API 积分与会员算力分开计算。',
    hint:'星流、LibDream、Kontext、IMG 1、Qwen Image 和可灵视频。参考素材需要公网 HTTPS 链接。' },
  { id: 'vidu', label: 'Vidu', category: '官方渠道', official: true, baseUrl: VIDU_BASE_URL, authMode: 'api-key',
    defaultDiscoveryMode: 'manual', defaultModelIds: Object.keys(VIDU_MODELS), createManifest: createViduManifest,
    notice: '填写 Vidu 中国区开放平台的 API Key，无需添加 Token 前缀。生成链接有效期为 24 小时，请及时下载。',
    hint: '图片和视频共用一组 Vidu 凭据，按输入自动选择文生、首帧、首尾帧或图片参考模式。' },
  { id: 'kling', label: '可灵 Kling AI', category: '官方渠道', official: true, baseUrl: KLING_BASE_URL, authMode: 'api-key',
    defaultDiscoveryMode: 'manual', defaultModelIds: Object.keys(KLING_MODELS), createManifest: createKlingManifest,
    notice: '请填写可灵中国区控制台新建的 API Key，无需添加 Bearer 前缀。请勿使用旧版 AK/SK。',
    hint: 'Kling 4.5 Preview、4.0、4.0 Flash 和 Image 4.0 共用一个 API Key。' },
  { id: "minimax-text", label: "MiniMax 官方 · 文本", category: "官方渠道", official: true, baseUrl: "https://api.minimax.cn/v1", authMode: "api-key", defaultDiscoveryMode: "manual", defaultModelIds: ["MiniMax-M3", "MiniMax-M2.7"], createManifest: () => ({ ...createDeepSeekTextManifest(), id: "minimax-text", title: "MiniMax 文本", modelDiscovery: undefined, capabilityRules: [{ capability: "chat.completions", remoteIdIncludes: ["minimax-"], operationId: "chat.completions" }] }), hint: "用于文本、剧本和分镜规划。" },
  { id: "minimax-image", label: "MiniMax 官方 · 图片", category: "官方渠道", official: true, baseUrl: "https://api.minimax.cn", authMode: "api-key", defaultDiscoveryMode: "manual", defaultModelIds: ["image-01", "image-01-live"], createManifest: createMiniMaxImageProviderManifest, hint: "支持文生图或单张人物参考图。" },
  { id: "minimax-h3", label: "MiniMax 官方 · 视频", category: "官方渠道", official: true, baseUrl: "https://api.minimax.cn", authMode: "api-key", defaultDiscoveryMode: "manual", defaultModelIds: ["MiniMax-H3", "MiniMax-H3-Max"], createManifest: createMiniMaxH3ProviderManifest, hint: "支持文生视频和首帧图生视频。" },
  { id: "minimax-tts", label: "MiniMax 官方 · 配音", category: "官方渠道", official: true, baseUrl: "https://api.minimaxi.com", authMode: "api-key", defaultDiscoveryMode: "manual", defaultModelIds: ["speech-2.8-hd", "speech-2.8-turbo"], createManifest: createMiniMaxTtsProviderManifest, hint: "在配音节点选择音色。" },
  { id: "seedance", label: "火山方舟 · Seedance 视频", category: "官方渠道", official: true, baseUrl: SEEDANCE_BASE_URL, authMode: "api-key", defaultDiscoveryMode: "remote", createManifest: createSeedanceProviderManifest, hint: "使用方舟 API Key 读取当前连接目录；目录不代表已开通或已验证的视频能力。" },
  { id: "seedream", label: "火山方舟 · Seedream 图片", category: "官方渠道", official: true, baseUrl: SEEDANCE_BASE_URL, authMode: "api-key", defaultDiscoveryMode: "remote", createManifest: createSeedreamProviderManifest, hint: "使用方舟 API Key 读取当前连接目录；目录不代表已开通或已验证的图片能力。" },
  { id: 'jimeng', label: '即梦 Jimeng AI', category: '官方渠道', official: true, baseUrl: JIMENG_BASE_URL,
    authMode: 'volcengine-ak-sk', defaultDiscoveryMode: 'manual', defaultModelIds: Object.keys(JIMENG_MODELS),
    createManifest: createJimengManifest,
    notice: '填写火山引擎 AK/SK，图片和视频共用一组凭据。视频 3.0 Pro 正在下线，仅适用于仍有权限的账号。',
    hint: '使用火山引擎视觉智能服务，按账号权限确认图片和视频能力。' },
  { id: "jimeng-image", legacy: true, label: "火山引擎 · 即梦图片", category: "官方渠道", official: true, baseUrl: JIMENG_BASE_URL, authMode: "volcengine-ak-sk", defaultDiscoveryMode: "manual", defaultModelIds: JIMENG_IMAGE_MODELS, createManifest: () => createJimengProviderManifest("image"), hint: "使用火山引擎 AK/SK；接口服务标识自动按即梦图片 API 配置。" },
  { id: "jimeng-video", legacy: true, label: "火山引擎 · 即梦视频", category: "官方渠道", official: true, baseUrl: JIMENG_BASE_URL, authMode: "volcengine-ak-sk", defaultDiscoveryMode: "manual", defaultModelIds: JIMENG_VIDEO_MODELS, createManifest: () => createJimengProviderManifest("video"), notice: "即梦视频 3.0 Pro 为存量接口，官方已标注下线中；仅账号仍有权限时使用。新视频可使用 Seedance。", hint: "即梦视频存量接口；使用火山引擎 AK/SK，只有账号仍开通时可用。" },
  { id: "wan27-t2v", label: "阿里云百炼 · Wan 文生视频", category: "官方渠道", official: true, baseUrl: "https://dashscope.aliyuncs.com", authMode: "api-key", defaultDiscoveryMode: "manual", defaultModelIds: ["wan2.7-t2v"], createManifest: () => createWan27ProviderManifest("t2v"), hint: "根据文字描述生成视频。" },
  { id: "wan27-i2v", label: "阿里云百炼 · Wan 图生视频", category: "官方渠道", official: true, baseUrl: "https://dashscope.aliyuncs.com", authMode: "api-key", defaultDiscoveryMode: "manual", defaultModelIds: ["wan2.7-i2v"], createManifest: () => createWan27ProviderManifest("i2v"), hint: "支持本地首帧、首尾帧和分镜自动接续。" },
  { id: "openai-gpt", label: "OpenAI · GPT API", category: "官方渠道", official: true, baseUrl: "https://api.openai.com/v1", authMode: "api-key", defaultDiscoveryMode: "remote", createManifest: () => ({ ...createDeepSeekTextManifest(), id: "openai-official-gpt", title: "OpenAI GPT", capabilityRules: [{ capability: "chat.completions", remoteIdIncludes: ["gpt-", "o1", "o3", "o4"], operationId: "chat.completions" }] }), hint: "使用 OpenAI 平台 API Key，自动读取模型目录。" },
  { id: "openai-text", label: "OpenAI-compatible · 文本", category: "兼容接口", official: false, baseUrl: "", authMode: "api-key", defaultDiscoveryMode: "remote", createManifest: () => ({ ...createDeepSeekTextManifest(), id: "openai-compatible-text", title: "OpenAI-compatible 文本", capabilityRules: [] }), hint: "填写服务商地址和 Key，自动读取模型目录。" },
  { id: "openai-compatible-custom", label: "OpenAI-compatible · 自定义渠道", category: "兼容接口", official: false, baseUrl: "https://api.openai.com/v1", authMode: "api-key", defaultDiscoveryMode: "remote", createManifest: () => ({ ...createOpenAiCompatibleProviderManifest(), id: "openai-compatible-custom" }), hint: "使用兼容 OpenAI API 的服务地址和 Key 读取模型目录。" },
  ...cindyProviderPresets.map((row): MediaProviderTemplate => ({
    id:'cindy-'+row.id, label:row.label, category:'兼容接口', official:false, baseUrl:row.baseUrl,
    authMode:'api-key', defaultDiscoveryMode:'remote', agentProtocol:row.protocol,
    hint:'保存后自动读取此连接的模型目录。',
    createManifest:()=>({...createDeepSeekTextManifest(),id:'cindy-'+row.id,title:row.label,capabilityRules:[],
      modelDiscovery:{method:'GET',pathCandidates:[row.modelsPath],resultPath:'data',idPath:'id'}})
  }))
];

export function findMediaProviderTemplate(id: string | undefined): MediaProviderTemplate | undefined {
  return id ? MEDIA_PROVIDER_PRESETS.find(template => template.id === id) : undefined;
}

export function matchMediaProviderTemplate(connection: { templateId?: string; manifestId: string; baseUrl?: string }, manifest?: ProviderManifest): MediaProviderTemplate | undefined {
  const byId = findMediaProviderTemplate(connection.templateId)
    ?? MEDIA_PROVIDER_PRESETS.find(template => template.createManifest().id === connection.manifestId);
  if (byId) return byId;
  if (!manifest) return MEDIA_PROVIDER_PRESETS.find(template => {
    if (!connection.baseUrl || !template.baseUrl) return false;
    try { return new URL(connection.baseUrl).origin === new URL(template.baseUrl).origin && template.official; } catch { return false; }
  });
  const signature = (candidate: ProviderManifest) => JSON.stringify({
    rules: [...candidate.capabilityRules].map(rule => [rule.capability, [...rule.remoteIdIncludes].sort(), rule.operationId ?? ""]).sort(),
    operations: Object.values(candidate.operations).map(operation => [operation.capability, operation.method, operation.path, operation.requestAdapter ?? "", operation.responseAdapter ?? ""]).sort()
  });
  const actual = signature(manifest);
  const exact = MEDIA_PROVIDER_PRESETS.find(template => signature(template.createManifest()) === actual);
  if (exact) return exact;

  // Older official connections may have custom manifest IDs or model hints,
  // but their operation contract still identifies the built-in channel.
  const operationSignature = (candidate: ProviderManifest) => JSON.stringify(
    Object.values(candidate.operations)
      .map(operation => [operation.capability, operation.method, operation.path, operation.requestAdapter ?? "", operation.responseAdapter ?? ""])
      .sort()
  );
  const byOperation = MEDIA_PROVIDER_PRESETS.find(template => {
    if (!template.official || !connection.baseUrl || !template.baseUrl) return false;
    try {
      return new URL(connection.baseUrl).origin === new URL(template.baseUrl).origin
        && operationSignature(template.createManifest()) === operationSignature(manifest);
    } catch {
      return false;
    }
  });
  if (byOperation) return byOperation;

  return MEDIA_PROVIDER_PRESETS.find(template => {
    if (!connection.baseUrl || !template.baseUrl) return false;
    try { return new URL(connection.baseUrl).origin === new URL(template.baseUrl).origin && template.official; } catch { return false; }
  });
}

function object(value: JsonValue | undefined): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function requiredText(value: JsonValue | undefined, label: string, max = 10000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${label} is required and must not exceed ${max} characters.`);
  return value.trim();
}
function imageUrls(variables: JsonObject, allowInline = false): string[] {
  const params = object(variables.params);
  const urls: JsonValue[] = [];
  for (const values of Object.values(object(variables.inputs))) {
    for (const value of Array.isArray(values) ? values : [values]) {
      const asset = object(value);
      if (asset.kind === "image" && asset.uri) urls.push(asset.uri);
    }
  }
  if (typeof params.first_frame_url === "string" && params.first_frame_url.trim()) urls.unshift(params.first_frame_url.trim());
  return [...new Set(urls)].map(value => imageReference(value, allowInline));
}
function imageReference(value: JsonValue, allowInline: boolean) {
  if (allowInline && typeof value === "string" && value.length <= 12_000_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value;
  const url = new URL(requiredText(value, "Reference image URL"));
  if (url.protocol !== "https:" || url.username || url.password || isPrivateProviderHostname(url.hostname)) throw new Error("Reference images must use public HTTPS URLs, not local files or private addresses.");
  return url.toString();
}
function choice(value: JsonValue | undefined, allowed: string[], label: string): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !allowed.includes(value)) throw new Error(`Unsupported ${label}.`);
  return value;
}
function duration(params: JsonObject, adapter: Adapter, model: string): number {
  const value = params.duration ?? 5;
  const allowed = videoDurations(adapter, model);
  if (typeof value !== "number" || !allowed.includes(value)) throw new Error(`Video duration must be ${allowed[0]}–${allowed.at(-1)} seconds.`);
  return value;
}

export function buildMediaProviderRequest(adapter: Adapter, variables: JsonObject): JsonObject {
  if(adapter==='liblib-image'||adapter==='liblib-video')return buildLiblibRequest(adapter,variables).body;
  if(adapter==='liblib-poll')throw Error('请通过原任务查询 LiblibAI 结果。');
  if (adapter === 'vidu-video' || adapter === 'vidu-image') return buildViduRequest(adapter,variables).body;
  if (adapter === 'kling-video' || adapter === 'kling-flash' || adapter === 'kling-preview' || adapter === 'kling-image') return buildKlingRequest(adapter, variables);
  if (adapter === "ai778-media") return buildAi778Request(variables);
  if (adapter === "seedance-video") return buildSeedanceRequest(variables);
  if (adapter === "jimeng-image" || adapter === "jimeng-video") return buildJimengRequest(adapter === "jimeng-image" ? "image" : "video", variables);
  if (adapter === "jimeng-poll") throw new Error("即梦查询只能使用原任务 ID 发起。");
  const inputAssets = Object.values(object(variables.inputs)).flatMap(values => Array.isArray(values) ? values : [values]).map(object);
  const videoInput = inputAssets.some(value => value.kind === "video");
  const audioInput = inputAssets.some(value => value.kind === "audio");
  if (videoInput || object(variables.params).reference_video_url) throw new Error("当前适配器不支持参考 MP4 视频，未提交；不能静默忽略视频或当成图片。");
  if (audioInput) throw new Error("当前适配器不支持参考音频，未提交；不能静默忽略音频或当成视频。");
  const model = requiredText(variables.modelId, "Model ID", 240);
  const prompt = requiredText(variables.prompt, "Prompt");
  const params = object(variables.params);
  const images = imageUrls(variables, adapter === "minimax-image" || adapter === "seedream-image" || acceptsShotFrame(adapter));
  if (adapter !== "wan27-i2v" && (params.last_frame_url || params.image_mode === "first_last_frame"))
    throw new Error("当前接口不支持指定尾帧，未提交。");
  if (adapter === "minimax-hailuo") {
    if (model !== "MiniMax-Hailuo-2.3-Fast" || images.length !== 1) throw new Error("Hailuo Fast requires one first-frame image.");
    const [seconds] = videoDurations(adapter, model);
    if ((params.duration ?? seconds) !== seconds || (params.resolution ?? "768P") !== "768P") throw new Error("This Hailuo Fast route requires 6 seconds and 768P.");
    return { model, prompt, first_frame_image: images[0], duration: seconds, resolution: "768P", prompt_optimizer: false };
  }
  if (adapter === "minimax-image") {
    if (!["image-01", "image-01-live"].includes(model)) throw new Error("Unsupported MiniMax image model.");
    if (prompt.length > 1500) throw new Error("MiniMax image prompt must not exceed 1500 characters.");
    if (images.length > 1) throw new Error("MiniMax image adapter accepts one character reference image.");
    const ratio = choice(params.aspect_ratio ?? params.ratio, ["1:1", "16:9", "4:3", "3:2", "2:3", "3:4", "9:16", ...(model === "image-01" ? ["21:9"] : [])], "image aspect ratio");
    return { model, prompt, n: 1, response_format: "url", aspect_ratio: ratio ?? "9:16", prompt_optimizer: false, ...(images.length ? { subject_reference: [{ type: "character", image_file: images[0] }] } : {}) };
  }
  if (adapter === "seedream-image") {
    const options = seedreamOptions(model);
    if (images.length > options.referenceLimit) throw new Error(`当前 Seedream 型号最多支持 ${options.referenceLimit} 张参考图。`);
    if (params.sequential_image_generation && params.sequential_image_generation !== 'disabled') throw new Error('当前 Seedream 节点按单图输出，请勿启用组图参数。');
    let size: string | undefined;
    if (typeof params.size === 'string' && /^\d{3,5}x\d{3,5}$/.test(params.size)) {
      const [width,height] = params.size.split('x').map(Number), area = width * height;
      if (area < options.minimumArea || area > options.maximumArea || width / height < 1/16 || width / height > 16) throw new Error('Seedream 自定义尺寸超出当前型号的像素面积或宽高比范围。');
      size = params.size;
    } else size = choice(params.size, options.sizes, 'Seedream image size');
    if (params.watermark !== undefined && typeof params.watermark !== 'boolean') throw new Error('Seedream watermark 必须是布尔值。');
    const format = choice(params.output_format, ['png','jpeg'], 'Seedream output format');
    if (format && !options.modern) throw new Error('所选型号无法确认支持 output_format，请使用默认输出格式。');
    return { model, prompt, stream: false, response_format: 'url', ...(images.length ? { image: images.length === 1 ? images[0] : images } : {}), ...(size ? { size } : {}),
      ...(params.watermark !== undefined ? { watermark: params.watermark } : {}), ...(format ? { output_format: format } : {}) };
  }
  if (adapter === "minimax-tts") {
    if (prompt.length >= 10000) throw new Error("Speech text must be shorter than 10000 characters.");
    if (images.length) throw new Error("Speech synthesis does not accept image references.");
    const voiceId = requiredText(params.voice_id, "Voice ID", 200);
    const speed = params.speed ?? 1;
    if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0.5 || speed > 2) throw new Error("Speech speed must be between 0.5 and 2.");
    return { model, text: prompt, stream: false, output_format: "url", voice_setting: { voice_id: voiceId, speed }, audio_setting: { format: "mp3" } };
  }
  if (adapter === "minimax-h3") {
    if (prompt.length > 7000) throw new Error("H3 prompt must not exceed 7000 characters.");
    // H3 uses the same text/image content envelope, but different resolution/duration limits.
    const mode = params.image_mode ?? "first_frame";
    if (!["first_frame", "reference_image"].includes(String(mode))) throw new Error("Unsupported H3 image mode.");
    if (images.length > (mode === "first_frame" ? 1 : 9)) throw new Error("Too many H3 image inputs.");
    const content = [{ type: "text", text: prompt }, ...images.map(url => ({ type: "image_url", image_url: { url }, role: mode }))];
    const resolution = choice(typeof params.resolution === "string" ? params.resolution.toUpperCase() : params.resolution, ["480P", "768P", "2K"], "H3 resolution");
    if (model.toLowerCase().includes("h3-max") && (resolution === "2K" || (images.length && params.image_mode === "reference_image"))) throw new Error("H3-Max does not support 2K or reference-image mode.");
    if (model.toLowerCase() === "minimax-h3" && resolution === "480P") throw new Error("H3 does not support 480P.");
    const ratio = choice(params.ratio, ["adaptive", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], "H3 ratio");
    if (images.length && params.image_mode !== "reference_image" && ratio && ratio !== "adaptive") throw new Error("H3 first-frame mode requires adaptive ratio.");
    return { model, content, duration: duration(params, adapter, model), ...(resolution ? { resolution } : {}), ...(ratio ? { ratio } : {}) };
  }
  if (prompt.length > 5000) throw new Error("Wan prompt must not exceed 5000 characters.");
  if (params.image_mode === "reference_image" && images.length) throw new Error("Wan 2.7 first-frame adapter does not support multi-image reference mode.");
  if (adapter === "wan27-t2v" && images.length) throw new Error("Choose the Wan 2.7 image-to-video adapter to use an image.");
  if (adapter === "wan27-i2v" && images.length !== 1) throw new Error("Wan 2.7 image-to-video requires exactly one first-frame image.");
  const resolution = choice(typeof params.resolution === "string" ? params.resolution.toUpperCase() : params.resolution, ["720P", "1080P"], "Wan 2.7 resolution");
  const ratio = choice(params.ratio, ["16:9", "9:16", "1:1", "4:3", "3:4"], "Wan 2.7 ratio");
  if (adapter === "wan27-i2v" && ratio) throw new Error("Wan image-to-video follows the first-frame ratio. Choose model default ratio.");
  const media = images.map(url => ({ type: "first_frame", url }));
  if (params.last_frame_url) media.push({ type: "last_frame", url: imageReference(params.last_frame_url, true) });
  else if (params.image_mode === "first_last_frame") throw new Error("请补充万相尾帧图片。");
  return { model, input: { prompt, ...(media.length ? { media } : {}) }, parameters: { duration: duration(params, adapter, model), ...(resolution ? { resolution } : {}), ...(ratio ? { ratio } : {}) } };
}
