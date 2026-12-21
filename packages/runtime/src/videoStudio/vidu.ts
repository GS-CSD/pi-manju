import type { JsonObject, JsonValue } from './model';
import { PROVIDER_MANIFEST_SCHEMA_VERSION, type ProviderManifest, type ProviderOperation } from './providerModel';
import { isPrivateProviderHostname } from './providerUrl';

export const VIDU_BASE_URL = 'https://api.vidu.cn';
export const VIDU_VIDEO_MODELS: Record<string, string> = {
  'viduq4-preview': 'Vidu Q4 Preview',
  'viduq3-pro': 'Vidu Q3 Pro',
  'viduq3-turbo': 'Vidu Q3 Turbo'
};
export const VIDU_MODELS: Record<string, string> = {...VIDU_VIDEO_MODELS, viduq2:'Vidu Q2 图片'};
export const VIDU_IMAGE_SIZES = ['1080p', '2K', '4K'];
export const VIDU_VIDEO_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'];
export const VIDU_IMAGE_RATIOS = [...VIDU_VIDEO_RATIOS, '21:9', '2:3', '3:2', 'auto'];
export function viduResolutions(model: string) {
  return ['540p', '720p', '1080p', ...(model === 'viduq4-preview' ? ['2K','4K'] : [])];
}
export function viduDurations(model: string, reference = false) {
  if (!Object.hasOwn(VIDU_VIDEO_MODELS, model) || reference && model === 'viduq3-pro') return [];
  const min = reference || model === 'viduq4-preview' ? 3 : 1;
  const max = reference && model === 'viduq3-turbo' ? 15 : 16;
  return Array.from({length:max-min+1}, (_,i)=>min+i);
}
export class ViduInputError extends Error {}

export function createViduManifest(): ProviderManifest {
  const manifest:ProviderManifest = {
    schemaVersion:PROVIDER_MANIFEST_SCHEMA_VERSION, id:'vidu', title:'Vidu', version:1,
    status:'approved', operations:{}, metadataCapabilityMaps:[], capabilityRules:[]
  };
  const mapping = {
    statusPath:'state', outputPaths:['creations.*.url'],
    statusMap:{queued:['created','queueing'], running:['processing'], succeeded:['success'], failed:['failed'], cancelled:['canceled','cancelled']}
  };
  for (const kind of ['video','image'] as const) {
    const capability = kind==='video'?'video.generate':'image.generate';
    const pollOperationId=kind+'.poll', cancelOperationId=kind+'.cancel';
    const shared={capability,requestKind:'json',responseKind:'json',responseAdapter:'vidu-media'} as const;
    manifest.capabilityRules.push({capability,operationId:capability,
      remoteIdIncludes:kind==='video'?Object.keys(VIDU_VIDEO_MODELS):['viduq2']});
    manifest.operations[capability]={...shared,id:capability,method:'POST',
      path:kind==='video'?'ent/v2/text2video':'ent/v2/reference2image',
      requestAdapter:kind==='video'?'vidu-video':'vidu-image',
      jobMapping:{...mapping,taskIdPath:'task_id',pollOperationId,cancelOperationId}};
    manifest.operations[pollOperationId]={...shared,id:pollOperationId,method:'GET',path:'ent/v2/tasks/{taskId}/creations',jobMapping:mapping};
    manifest.operations[cancelOperationId]={...shared,id:cancelOperationId,method:'POST',path:'ent/v2/tasks/{taskId}/cancel',jobMapping:mapping};
  }
  return manifest;
}

function record(value:unknown):JsonObject {
  return value && typeof value==='object' && !Array.isArray(value) ? value as JsonObject : {};
}
function media(value:JsonValue | undefined, image:boolean):string {
  if (typeof value==='string') {
    if (image && /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value;
    if (URL.canParse(value)) {
      const url=new URL(value);
      if (url.protocol==='https:' && !url.username && !url.password && !isPrivateProviderHostname(url.hostname)) return url.href;
    }
  }
  throw new ViduInputError(image?'Vidu 需要 PNG、JPEG、WebP 图片或公网 HTTPS 图片链接。':'Vidu 参考音频需要公网 HTTPS 的 MP3 链接。');
}
function option(value:JsonValue|undefined, options:string[], fallback:string):string {
  if (value==null || value==='') return fallback;
  const found = typeof value==='string' && options.find(item=>item.toLowerCase()===value.toLowerCase());
  if (!found) throw new ViduInputError('Vidu 当前参数仅支持 '+options.join('、')+'。');
  return found;
}

// Return the endpoint with the body so the job receipt always describes the actual mode.
export function buildViduRequest(adapter:'vidu-image'|'vidu-video', variables:JsonObject) {
  const model=variables.modelId, image=adapter==='vidu-image';
  if (typeof model!=='string' || (image ? model!=='viduq2' : !Object.hasOwn(VIDU_VIDEO_MODELS,model)))
    throw new ViduInputError('Vidu 模型与当前节点不匹配，请重新选择模型。');
  const params=record(variables.params);
  const reference=!image && option(params.image_mode,['first_frame','reference_image','first_last_frame'],'first_frame')==='reference_image';
  const prompt=typeof variables.prompt==='string'?variables.prompt.trim():'';
  const max=image?2000:reference && model==='viduq3-turbo'?5000:20000;
  if (!prompt || Array.from(prompt).length>max) throw new ViduInputError('Vidu 提示词应为 1 至 '+max+' 个字符。');
  if (params.reference_video_url) throw new ViduInputError('此 Vidu 接口不支持参考视频，请先移除视频。');
  const pictures=new Set<string>(), sounds=new Set<string>();
  if (params.first_frame_url) pictures.add(media(params.first_frame_url,true));
  if (params.reference_audio_url) sounds.add(media(params.reference_audio_url,false));
  for (const values of Object.values(record(variables.inputs))) {
    for (const value of Array.isArray(values)?values:[values]) {
      const asset=record(value);
      if (asset.kind==='video') throw new ViduInputError('此 Vidu 接口不支持参考视频，请先断开视频输入。');
      if (asset.kind==='image') pictures.add(media(asset.uri,true));
      if (asset.kind==='audio') sounds.add(media(asset.uri,false));
    }
  }
  const images=[...pictures];
  const body:JsonObject={model,prompt};
  if (params.seed!=null && params.seed!==-1) {
    if (typeof params.seed!=='number' || !Number.isSafeInteger(params.seed) || params.seed<0) throw new ViduInputError('Vidu 随机种子应为非负整数。');
    body.seed=params.seed;
  }
  if (sounds.size) {
    if (!reference || model!=='viduq4-preview' || sounds.size>3 || params.generate_audio===false)
      throw new ViduInputError('Vidu 参考音频仅支持 Q4 Preview 的图片参考模式，需开启声音，最多 3 段 MP3。');
    body.sounds=[...sounds];
  }
  if (params.last_frame_url && (image || reference || images.length!==1))
    throw new ViduInputError('Vidu 首尾帧需要一张首帧和一张尾帧，请检查输入并切换到首帧模式。');
  let path:string;
  if (image) {
    if (images.length>7) throw new ViduInputError('Vidu Q2 最多接收 7 张参考图。');
    path='ent/v2/reference2image';
    body.resolution=option(params.size,VIDU_IMAGE_SIZES,'1080p');
    body.aspect_ratio=option(params.aspect_ratio??params.ratio,VIDU_IMAGE_RATIOS,'16:9');
    if (body.aspect_ratio==='auto' && !images.length) throw new ViduInputError('Vidu 跟随原图比例需要至少一张参考图。');
  } else {
    const seconds=viduDurations(model,reference);
    if (!seconds.length) throw new ViduInputError('Vidu Q3 Pro 不支持多图参考，请使用 Q4 Preview 或 Q3 Turbo。');
    const duration=params.duration??5;
    if (typeof duration!=='number' || !seconds.includes(duration))
      throw new ViduInputError('当前 Vidu 模式支持 '+seconds[0]+' 至 '+seconds.at(-1)+' 秒的整数时长。');
    body.duration=duration;
    body.resolution=option(params.resolution,viduResolutions(model),'720p');
    if (params.dynamic_range==='hdr') throw new ViduInputError('Vidu 当前不支持 HDR，请将动态范围设为 SDR。');
    if (reference) {
      const limit=model==='viduq4-preview'?15:7;
      if (!images.length || images.length>limit) throw new ViduInputError('Vidu 图片参考模式需要 1 至 '+limit+' 张参考图。');
      path='ent/v2/reference2video';
    } else if (params.last_frame_url) {
      images.push(media(params.last_frame_url,true));
      path='ent/v2/start-end2video';
    } else if (params.image_mode==='first_last_frame') {
      throw new ViduInputError('请补充 Vidu 尾帧图片。');
    } else if (images.length) {
      if (images.length!==1) throw new ViduInputError('Vidu 首帧模式仅支持 1 张图片，多图请切换到图片参考。');
      path='ent/v2/img2video';
      body.is_rec=false;
    } else path='ent/v2/text2video';
    if (!images.length || reference) body.aspect_ratio=option(params.ratio,VIDU_VIDEO_RATIOS,'16:9');
    if (reference && model==='viduq3-turbo') {
      if (params.generate_audio===false) throw new ViduInputError('Q3 Turbo 图片参考不支持指定静音，请使用 Q4 Preview。');
    } else body.audio=params.generate_audio!==false;
  }
  if (images.length) body.images=images;
  if (new TextEncoder().encode(JSON.stringify(body)).length>=20_000_000)
    throw new ViduInputError('Vidu 请求需小于 20 MB，请压缩参考图或改用公网 HTTPS 链接。');
  return {path,body};
}

export function normalizeViduResponse(payload:unknown, operation:ProviderOperation, taskId?:string):JsonObject {
  if (!payload || typeof payload!=='object' || Array.isArray(payload)) throw Error('Vidu 返回格式无效。');
  const result=record(payload);
  if (operation.id.endsWith('.cancel')) {
    if (Object.keys(result).length) throw Error('无法确认 Vidu 取消结果。');
    return {state:'cancelled'};
  }
  const id=operation.method==='GET'?result.id:result.task_id;
  if (typeof id!=='string' || !/^[A-Za-z0-9_-]{1,500}$/.test(id) || (operation.method==='GET' && id!==taskId))
    throw Error('Vidu 任务 ID 缺失或与原任务不符。');
  const state=result.state;
  if (typeof state!=='string') throw Error('Vidu 任务缺少状态。');
  const creations=state==='success' && Array.isArray(result.creations) ? result.creations.filter(item=>{
    const uri=record(item).url;
    if (typeof uri!=='string' || !URL.canParse(uri)) return false;
    const url=new URL(uri);
    return url.protocol==='https:' && !url.username && !url.password && !isPrivateProviderHostname(url.hostname);
  }):[];
  return {task_id:id,state,creations,...(result.progress!=null && {progress:result.progress})};
}
