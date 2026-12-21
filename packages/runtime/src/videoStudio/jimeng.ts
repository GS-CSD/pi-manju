import type { JsonObject, JsonValue } from './model';
import { videoDurations } from './videoDuration';
import type { ProviderManifest } from './providerModel';
import { PROVIDER_MANIFEST_SCHEMA_VERSION } from './providerModel';
import { isPrivateProviderHostname } from './providerUrl';

export const JIMENG_BASE_URL = 'https://visual.volcengineapi.com';
export const JIMENG_IMAGE_MODELS = ['jimeng_seedream46_cvtob', 'jimeng_t2i_v40'] as const;
export const JIMENG_VIDEO_MODELS = ['jimeng_ti2v_v30_pro'] as const;
export const JIMENG_MODELS: Record<string, string> = {
  jimeng_seedream46_cvtob: '即梦图片 4.6',
  jimeng_t2i_v40: '即梦图片 4.0',
  jimeng_ti2v_v30_pro: '即梦视频 3.0 Pro'
};
export class JimengInputError extends Error {}

// Keep the original image and video manifests immutable for persisted job fingerprints.
export function createJimengManifest(): ProviderManifest {
  const image = createJimengProviderManifest('image');
  const video = createJimengProviderManifest('video');
  return {
    ...image, id: 'volcengine-jimeng', title: '即梦 Jimeng AI',
    capabilityRules: [...image.capabilityRules, ...video.capabilityRules],
    operations: { ...image.operations, ...video.operations }
  };
}
export function isJimengAdapter(adapter?: string): boolean { return Boolean(adapter?.startsWith('jimeng-')); }
export function createJimengProviderManifest(kind: 'image' | 'video'): ProviderManifest {
  const capability = kind === 'image' ? 'image.generate' : 'video.generate';
  const mapping = { taskIdPath: 'task_id', statusPath: 'status', outputPaths: kind === 'image' ? ['image_urls.*'] : ['video_url'],
    statusMap: { queued: ['in_queue'], running: ['generating'], succeeded: ['done'], failed: ['failed', 'not_found', 'expired'], cancelled: ['cancelled'] } };
  return { schemaVersion: PROVIDER_MANIFEST_SCHEMA_VERSION, id: `volcengine-jimeng-${kind}`, title: `即梦官方 · ${kind === 'image' ? '图片' : '视频'}`, version: 1, status: 'approved', metadataCapabilityMaps: [],
    capabilityRules: [{ capability, remoteIdIncludes: [...(kind === 'image' ? JIMENG_IMAGE_MODELS : JIMENG_VIDEO_MODELS)], operationId: capability }], operations: {
      [capability]: { id: capability, capability, method: 'POST', path: '/', requestKind: 'json', responseKind: 'json', requestAdapter: kind === 'image' ? 'jimeng-image' : 'jimeng-video', responseAdapter: 'jimeng-media', jobMapping: { ...mapping, pollOperationId: `${kind}.poll` } },
      [`${kind}.poll`]: { id: `${kind}.poll`, capability, method: 'POST', path: '/', requestKind: 'json', responseKind: 'json', requestAdapter: 'jimeng-poll', responseAdapter: 'jimeng-media', jobMapping: mapping }
    } };
}
const object = (value: JsonValue | undefined): JsonObject => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
export function buildJimengRequest(kind: 'image' | 'video', variables: JsonObject): JsonObject {
  const models: readonly string[] = kind === 'image' ? JIMENG_IMAGE_MODELS : JIMENG_VIDEO_MODELS;
  if (typeof variables.modelId !== 'string' || !models.includes(variables.modelId)) throw new JimengInputError('请选择此即梦接口支持的服务标识（req_key），不能填写方舟模型 ID。');
  if (typeof variables.prompt !== 'string' || !variables.prompt.trim() || variables.prompt.length > 10000) throw new JimengInputError('即梦需要非空提示词，最长 10000 字符。');
  const params = object(variables.params), assets = Object.values(object(variables.inputs)).flatMap(values => Array.isArray(values) ? values : [values]).map(object);
  if (assets.some(asset => asset.kind === 'video' || asset.kind === 'audio') || params.reference_video_url || params.reference_audio_url) throw new JimengInputError('此即梦接口不支持参考音视频，请使用支持相应输入的 Seedance 模型。');
  if (kind === 'video' && params.image_mode === 'reference_image') throw new JimengInputError('即梦视频仅支持首帧，请把图片用途切换为首帧。');
  if (params.last_frame_url || params.image_mode === 'first_last_frame') throw new JimengInputError('此即梦视频接口仅支持首帧，不能忽略尾帧生成。');
  const images = [...new Set([...(typeof params.first_frame_url === 'string' && params.first_frame_url.trim() ? [params.first_frame_url.trim()] : []), ...assets.filter(asset => asset.kind === 'image').map(asset => String(asset.uri ?? ''))])];
  const limit = kind === 'video' ? 1 : variables.modelId === 'jimeng_t2i_v40' ? 10 : 14;
  if (images.length > limit) throw new JimengInputError(`当前即梦接口最多支持 ${limit} 张参考图。`);
  const inline: string[] = [], urls: string[] = [];
  for (const image of images) {
    const data = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
    if (data?.[1] === 'webp' || /\.webp(?:[?#]|$)/i.test(image)) throw new JimengInputError('即梦参考图请使用 JPEG 或 PNG 格式。');
    if (data) { if (image.length > 12_000_000) throw new JimengInputError('即梦参考图过大。'); inline.push(data[2]); continue; }
    let url: URL; try { url = new URL(image); } catch { throw new JimengInputError('即梦参考图片需要 HTTPS 地址或实际图片数据。'); }
    if (url.protocol !== 'https:' || url.username || url.password || isPrivateProviderHostname(url.hostname)) throw new JimengInputError('即梦参考图片不能使用本机或私有网络地址。');
    urls.push(url.toString());
  }
  if (inline.length && urls.length) throw new JimengInputError('即梦参考图不能混用 Base64 与 URL，请统一图片来源，避免接口忽略部分图片。');
  const body: JsonObject = { req_key: variables.modelId, prompt: variables.prompt.trim(), ...(inline.length ? { binary_data_base64: inline } : urls.length ? { image_urls: urls } : {}) };
  if (params.seed !== undefined) {
    if (typeof params.seed !== 'number' || !Number.isSafeInteger(params.seed) || params.seed < -1) throw new JimengInputError('即梦 seed 必须是 -1 或非负安全整数。');
    body.seed = params.seed;
  }
  if (kind === 'image') {
    body.force_single = true;
    if (params.size !== undefined && params.size !== '') {
      const area = typeof params.size === 'string' ? ({ '1K': 1024 ** 2, '2K': 2048 ** 2, '4K': 4096 ** 2 } as Record<string, number>)[params.size] : params.size;
      if (typeof area !== 'number' || !Number.isInteger(area) || area < 1024 ** 2 || area > 4096 ** 2) throw new JimengInputError('即梦图片尺寸请选择 1K、2K、4K 或有效像素面积。');
      body.size = area;
    }
  } else {
    const duration = params.duration ?? 5;
    if (typeof duration !== 'number' || !videoDurations('jimeng-video', '').includes(duration)) throw new JimengInputError('当前即梦视频接口只支持 5 秒或 10 秒。');
    body.frames = duration * 24 + 1;
    if (params.resolution) throw new JimengInputError('当前即梦 3.0 Pro 使用接口默认清晰度，请清空分辨率设置。');
    if (params.ratio && !['16:9','4:3','1:1','3:4','9:16','21:9'].includes(String(params.ratio))) throw new JimengInputError('即梦不支持此视频画幅。');
    if (images.length && params.ratio) throw new JimengInputError('即梦图生视频按首帧比例构图，请清空画幅设置。');
    if (params.ratio) body.aspect_ratio = params.ratio;
  }
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 10 * 1024 * 1024) throw new JimengInputError('即梦请求超过 10 MB，请减少或压缩参考图片。');
  return body;
}
export function buildJimengPollRequest(modelId?: string, taskId?: string): JsonObject {
  if (!modelId || ![...JIMENG_IMAGE_MODELS, ...JIMENG_VIDEO_MODELS].includes(modelId as typeof JIMENG_IMAGE_MODELS[number]) || !taskId) throw Error('即梦查询缺少原始服务标识或任务 ID。');
  return { req_key: modelId, task_id: taskId, ...(JIMENG_IMAGE_MODELS.includes(modelId as typeof JIMENG_IMAGE_MODELS[number]) ? { req_json: JSON.stringify({ return_url: true }) } : {}) };
}
export function normalizeJimengResponse(value: unknown, polling: boolean, taskId?: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('即梦响应格式无效。');
  const payload = value as JsonObject, data = object(payload.data);
  if ((typeof payload.code !== 'string' && typeof payload.code !== 'number') || !/^\d+$/.test(String(payload.code))) throw Error('即梦未返回有效业务状态。');
  if (Number(payload.code) !== 10000) return { status: 'failed' };
  if (!polling && (typeof data.task_id !== 'string' || !data.task_id.trim())) throw Error('即梦未返回任务 ID。');
  if (polling && taskId && data.task_id != null && data.task_id !== taskId) throw Error('即梦查询结果与原任务不符。');
  const result: JsonObject = { task_id: polling && taskId ? taskId : data.task_id ?? '', status: typeof data.status === 'string' ? data.status : polling ? 'unknown' : 'in_queue' };
  if (data.progress != null) result.progress = data.progress;
  // Outputs are only trusted after the business success code and terminal state both agree.
  if (result.status === 'done') {
    if (Array.isArray(data.image_urls)) result.image_urls = data.image_urls;
    if (typeof data.video_url === 'string') result.video_url = data.video_url;
  }
  return result;
}
