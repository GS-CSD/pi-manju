import type { JsonObject, JsonValue } from "./model";
import { isSeedance25, videoDurations } from './videoDuration';
import { PROVIDER_MANIFEST_SCHEMA_VERSION, type ProviderManifest } from "./providerModel";
import { isPrivateProviderHostname } from "./providerUrl";

export const SEEDANCE_MANIFEST_ID = "volcengine-seedance";
export const SEEDANCE_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";

// Official protocol: https://docs.volcengine.com/docs/82379/1520757?lang=zh
export function createSeedanceProviderManifest(): ProviderManifest {
  return {
    schemaVersion: PROVIDER_MANIFEST_SCHEMA_VERSION,
    id: SEEDANCE_MANIFEST_ID, version: 1, title: "火山方舟 · Seedance", status: "approved",
    modelDiscovery: { method: "GET", pathCandidates: ["models"], resultPath: "data", idPath: "id" },
    metadataCapabilityMaps: [],
    capabilityRules: [{ capability: "video.generate", remoteIdIncludes: ["seedance"], operationId: "video.generate" }],
    operations: {
      "video.generate": {
        id: "video.generate", capability: "video.generate", method: "POST",
        path: "contents/generations/tasks", requestKind: "json", responseKind: "json",
        requestAdapter: "seedance-video",
        jobMapping: { taskIdPath: "id", outputPaths: [], pollOperationId: "video.poll" }
      },
      "video.poll": {
        id: "video.poll", capability: "video.generate", method: "GET",
        path: "contents/generations/tasks/{taskId}", requestKind: "json", responseKind: "json",
        jobMapping: {
          taskIdPath: "id", statusPath: "status", outputPaths: ["content.video_url"], errorPath: "error.message",
          statusMap: { queued: ["queued"], running: ["running"], succeeded: ["succeeded"], failed: ["failed", "expired"], cancelled: ["cancelled"] }
        }
      }
    }
  };
}

function object(value: JsonValue | undefined): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function mediaUrl(value: JsonValue | undefined, media: "image" | "video" | "audio" = "image"): string {
  if (typeof value !== "string") throw new Error(`Seedance reference requires a public HTTPS ${media} URL or Ark asset ID.`);
  if (media === 'image' && value.length <= 12_000_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value;
  const asset = /^asset:\/\/[A-Za-z0-9_-]+$/.test(value);
  if (asset) return value;
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`Seedance reference requires a public HTTPS ${media} URL or Ark asset ID.`); }
  if (url.protocol !== "https:" || url.username || url.password || isPrivateProviderHostname(url.hostname)) {
    throw new Error(`Seedance cannot read local files or private URLs. Use a public HTTPS ${media} URL or Ark asset ID.`);
  }
  return url.toString();
}

export function buildSeedanceRequest(variables: JsonObject): JsonObject {
  if (typeof variables.modelId !== "string" || !variables.modelId.trim()) throw new Error("Seedance requires a model ID selected from your account.");
  if (typeof variables.prompt !== "string" || !variables.prompt.trim()) throw new Error("Seedance requires a non-empty prompt.");
  const params = object(variables.params);
  const inputs = object(variables.inputs);
  const content: JsonValue[] = [{ type: "text", text: variables.prompt.trim() }];
  const references: JsonValue[] = [], videos: JsonObject[] = [], audios: JsonObject[] = [];
  for (const values of Object.values(inputs)) {
    for (const value of Array.isArray(values) ? values : [values]) {
      const asset = object(value);
      if (asset.kind === "image" && asset.uri) references.push(asset.uri);
      if (asset.kind === "video" && asset.uri) videos.push(asset);
      if (asset.kind === "audio" && asset.uri) audios.push(asset);
    }
  }
  if (typeof params.first_frame_url === "string" && params.first_frame_url.trim()) references.unshift(params.first_frame_url.trim());
  const lastFrameUrl = typeof params.last_frame_url === "string" ? params.last_frame_url.trim() : "";
  const manualAudioUrl = typeof params.reference_audio_url === "string" ? params.reference_audio_url.trim() : "";
  const taskType = params.omni_reference_task_type ?? "auto";
  if (!["auto", "reference", "edit", "extend"].includes(String(taskType))) throw new Error("Unsupported Seedance task type.");
  if (audios.length > 1) throw new Error("Seedance supports one connected reference audio in this workflow.");
  if (audios.length && manualAudioUrl) throw new Error("Use either one connected audio or a manual reference audio URL, not both.");
  const connectedAudioUri = audios[0]?.uri;
  const audioUrl: string | undefined = manualAudioUrl || (typeof connectedAudioUri === "string" ? connectedAudioUri : undefined);
  if (audios.length && !audioUrl) throw new Error("Seedance reference audio requires a public HTTPS URL.");
  if (audioUrl && audios[0]?.mimeType && !["audio/wav", "audio/mpeg"].includes(String(audios[0].mimeType))) throw new Error("Seedance reference audio must be WAV or MP3.");
  const unique = [...new Set(references)];
  const is25 = isSeedance25(variables.modelId);
  const is20 = /seedance[-_.]?2[-_.]?0|seedance-2-0/i.test(variables.modelId);
  const frameMode = lastFrameUrl ? "first_last_frame" : params.image_mode ?? ((videos.length || params.reference_video_url || audioUrl) ? "reference_image" : "first_frame");
  if (!["first_frame", "first_last_frame", "reference_image"].includes(String(frameMode))) throw new Error("Unsupported Seedance image mode.");
  const manualVideo = typeof params.reference_video_url === "string" ? params.reference_video_url.trim() : "";
  if (frameMode === "first_last_frame" && (!unique.length || videos.length || manualVideo || audioUrl)) throw new Error("首尾帧模式只支持首帧与尾帧图片，不能混用参考音视频。");
  if (frameMode === "first_frame" && unique.length > 1) throw new Error("首帧模式只能使用一张图片；多图请切换为参考图模式。");
  if (frameMode !== "reference_image" && (videos.length || manualVideo || audioUrl)) throw new Error("首尾帧/首帧模式不能混用参考音视频。");
  const imageLimit = is25 ? (/flash/i.test(variables.modelId) ? 10 : 30) : 9;
  if (frameMode === "reference_image" && unique.length > imageLimit) throw new Error(`当前 Seedance 型号最多支持 ${imageLimit} 张参考图。`);
  if (frameMode === "first_last_frame" && unique.length > 2) throw new Error("首尾帧模式只支持两张图片。");
  for (const [index, reference] of unique.entries()) {
    const role = frameMode === "first_last_frame" ? index === 0 ? "first_frame" : "last_frame" : frameMode === "first_frame" ? "first_frame" : "reference_image";
    content.push({ type: "image_url", image_url: { url: mediaUrl(reference, "image") }, role });
  }
  if (lastFrameUrl) {
    if (unique.length !== 1) throw new Error("填写尾帧地址时必须仅提供一张首帧图片。");
    content.push({ type: "image_url", image_url: { url: mediaUrl(lastFrameUrl, "image") }, role: "last_frame" });
  } else if (frameMode === "first_last_frame" && unique.length !== 2) throw new Error("首尾帧模式必须提供两张图片。");
  if (videos.length || manualVideo) {
    if (!/seedance[-_]?2(?:[-_.]|$)/i.test(variables.modelId)) throw new Error("参考 MP4 需要支持视频输入的 Seedance2 模型；当前模型或端点 ID 无法确认支持，未提交。");
    if (videos.length > 1) throw new Error("当前适配器一次只支持一个参考 MP4，请减少视频输入。");
    const video = videos[0], uri = manualVideo || video?.uri;
    if (video && video.mimeType && video.mimeType !== "video/mp4") throw new Error("建模参考视频必须为 MP4，不能当成图片发送。");
    let publicUrl: string;
    try { publicUrl = mediaUrl(uri, "video"); } catch { throw new Error("视频模型不能读取本机 MP4。请授权上传，并填写该建模视频对应的公网 HTTPS 地址或 Ark 素材 ID；本模块不会自动上传。"); }
    if (!video && !publicUrl.startsWith("asset://") && !/\.(mp4|mov)(?:$|\?)/i.test(publicUrl)) throw new Error("请提供 MP4/MOV 参考视频地址或 Ark 素材 ID。");
    content.push({ type: "video_url", video_url: { url: publicUrl }, role: "reference_video" });
  }
  if (audioUrl) {
    if (!is25 && !is20) throw new Error("当前 Seedance 型号无法确认支持参考音频。");
    if (!is25 && !videos.length && !manualVideo && !unique.length) throw new Error("Seedance 2.0 的参考音频必须与至少一段参考视频或一张参考图一起使用。");
    content.push({ type: "audio_url", audio_url: { url: mediaUrl(audioUrl, "audio") }, role: "reference_audio" });
  }
  if (taskType === "edit" && !videos.length && !manualVideo) throw new Error("Seedance 视频编辑任务必须连接或填写一段参考视频。");
  if (taskType === "extend" && !videos.length && !manualVideo) throw new Error("Seedance 视频延长任务必须连接或填写一段参考视频。");
  if (["edit", "extend"].includes(String(taskType)) && !is25) throw new Error("显式视频编辑/延长任务类型仅支持 Seedance 2.5 系列。");
  const body: JsonObject = { model: variables.modelId, content, duration: 5 };
  if (params.duration !== undefined) {
    const maxDuration = videoDurations('seedance-video', variables.modelId).at(-1)!;
    if (typeof params.duration !== "number" || !Number.isInteger(params.duration) || (params.duration !== -1 && (params.duration < 2 || params.duration > maxDuration))) throw new Error(`Seedance duration must be -1 or an integer between 2 and ${maxDuration} seconds; model-specific limits still apply.`);
    body.duration = params.duration;
  }
  const resolutionOptions = /2[-_.]?5/i.test(variables.modelId) && /flash/i.test(variables.modelId) ? ["480p", "720p"]
    : /2[-_.]?5/i.test(variables.modelId) ? ["480p", "720p", "1080p"]
      : /2[-_.]?0/i.test(variables.modelId) && !/mini|fast/i.test(variables.modelId) ? ["480p", "720p", "1080p", "4k"]
        : /seedance[-_.]?2/i.test(variables.modelId) ? ["480p", "720p"] : ["480p", "720p", "1080p"];
  for (const [key, allowed] of Object.entries({ resolution: resolutionOptions, ratio: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"] })) {
    if (params[key] === undefined) continue;
    if (typeof params[key] !== "string" || !allowed.includes(params[key] as string)) throw new Error(`Invalid Seedance ${key}.`);
    body[key] = params[key];
  }
  if (params.generate_audio !== undefined) {
    if (typeof params.generate_audio !== "boolean") throw new Error("Seedance generate_audio must be boolean.");
    body.generate_audio = params.generate_audio;
  }
  if (params.watermark !== undefined) {
    if (typeof params.watermark !== "boolean") throw new Error("Seedance watermark must be boolean.");
    body.watermark = params.watermark;
  }
  if (params.output_format !== undefined) {
    if (typeof params.output_format !== "string" || !["mp4", "mov"].includes(params.output_format)) throw new Error("Seedance output_format must be mp4 or mov.");
    if (params.output_format === "mov" && !is25) throw new Error("MOV output is currently supported only by Seedance 2.5.");
    body.output_format = params.output_format;
  }
  if (params.omni_reference_task_type !== undefined) {
    if (typeof taskType !== "string") throw new Error("Invalid Seedance task type.");
    if (taskType !== "auto" && !is25) throw new Error("Explicit task type is currently supported only by Seedance 2.5.");
    body.omni_reference_task_type = taskType;
    if (taskType === "edit") {
      if ((params.ratio ?? "adaptive") !== "adaptive" || (params.duration ?? -1) !== -1) throw new Error("Seedance 2.5 edit requires adaptive ratio and duration -1.");
      body.ratio = "adaptive"; body.duration = -1;
    }
    if (taskType === "extend") {
      if ((params.ratio ?? "adaptive") !== "adaptive") throw new Error("Seedance 2.5 extend requires adaptive ratio.");
      body.ratio = "adaptive";
    }
  }
  return body;
}
