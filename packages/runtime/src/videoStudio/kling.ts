import type { JsonObject, JsonValue } from './model';
import { PROVIDER_MANIFEST_SCHEMA_VERSION, type ProviderManifest, type ProviderOperation } from './providerModel';
import { isPrivateProviderHostname } from './providerUrl';
import { videoDurations } from './videoDuration';

export const KLING_BASE_URL = 'https://api-beijing.klingai.com';
export const KLING_MODELS: Record<string,string> = {
  'kling-4.5-preview': 'Kling 4.5 Preview',
  'kling-4.0': 'Kling 4.0',
  'kling-4.0-flash': 'Kling 4.0 Flash',
  'kling-image-4.0': 'Kling Image 4.0'
};
export const KLING_IMAGE_SIZES = ['2K','4K','8K'];
export const KLING_IMAGE_RATIOS = ['auto','16:9','9:16','1:1','4:3','3:4','3:2','2:3','21:9'];
export function klingResolutions(model: string) {
  if (model === 'kling-4.5-preview') return ['480p','1080p'];
  return model === 'kling-4.0-flash' ? ['720p'] : ['720p','1080p','4k'];
}

const routes = {
  'kling-preview': {model:'kling-4.5-preview', path:'text-to-video/kling-4.5-preview', id:'video.preview'},
  'kling-video': {model:'kling-4.0', path:'omni-video/kling-4.0', id:'video.generate'},
  'kling-flash': {model:'kling-4.0-flash', path:'omni-video/kling-4.0-flash', id:'video.flash'},
  'kling-image': {model:'kling-image-4.0', path:'image-generation/kling-4.0', id:'image.generate'}
} as const;
type Adapter = keyof typeof routes;
export function createKlingManifest(includePreview=true): ProviderManifest {
  const manifest: ProviderManifest = {
    schemaVersion:PROVIDER_MANIFEST_SCHEMA_VERSION,id:'kling',version:1,title:'可灵 Kling AI',
    status:'approved',operations:{},metadataCapabilityMaps:[],capabilityRules:[]
  };
  const mapping = {
    statusPath:'status', taskIdPath:'id', outputPaths:['outputs.*.url'],
    statusMap:{queued:['submitted'],running:['processing'],succeeded:['succeeded'],failed:['failed']}
  };
  // Flash includes the standard model's name. Match the more specific rule first.
  for (const adapter of ['kling-preview','kling-flash','kling-video','kling-image'] as const) {
    if (!includePreview && adapter==='kling-preview') continue;
    const {model,path,id}=routes[adapter];
    const capability=adapter==='kling-image'?'image.generate':'video.generate';
    const pollOperationId=adapter==='kling-image'?'image.poll':'video.poll';
    const shared={capability,requestKind:'json',responseKind:'json',responseAdapter:'kling-media'} as const;
    manifest.capabilityRules.push({capability,remoteIdIncludes:[model],operationId:id});
    manifest.operations[id]={...shared,id,method:'POST',path,requestAdapter:adapter,jobMapping:{...mapping,pollOperationId}};
    manifest.operations[pollOperationId]={...shared,id:pollOperationId,method:'GET',path:'tasks',jobMapping:mapping};
  }
  return manifest;
}

function record(value: unknown): JsonObject {
  return value && typeof value==='object' && !Array.isArray(value) ? value as JsonObject : {};
}
// Only expose local validation messages. Do not relay URLs or provider response text.
export class KlingInputError extends Error {}
function reference(uri: JsonValue | undefined, image: boolean) {
  if (typeof uri==='string') {
    if (image && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(uri) && uri.length<=41943040+23)
      return uri.slice(uri.indexOf(',')+1);
    if (/^https:\/\//i.test(uri)) {
      if (!URL.canParse(uri)) throw new KlingInputError('可灵参考地址格式无效。');
      const url=new URL(uri);
      if (!url.username && !url.password && !isPrivateProviderHostname(url.hostname)) return url.href;
    }
  }
  throw new KlingInputError(image?'可灵仅支持 JPG、PNG 图片或公网 HTTPS 图片链接。':'可灵参考视频需要公网 HTTPS 链接。');
}
function choice(value:JsonValue | undefined, options:string[], fallback:string) {
  if (value==null || value==='') return fallback;
  if(typeof value!=='string')throw new KlingInputError('可灵参数格式无效。');
  const result=options.find(item=>item.toLowerCase()===String(value).toLowerCase());
  if (!result) throw new KlingInputError('可灵参数不支持，请选择 '+options.join('、')+'。');
  return result;
}

export function buildKlingRequest(adapter:Adapter, variables:JsonObject): JsonObject {
  const model=routes[adapter].model;
  if (variables.modelId!==model) throw new KlingInputError('可灵模型与接口不匹配，请重新选择模型。');
  const preview=adapter==='kling-preview';
  const image=adapter==='kling-image';
  const params=record(variables.params);
  const prompt=typeof variables.prompt==='string'?variables.prompt.trim():'';
  if(!prompt)throw new KlingInputError('请填写可灵生成提示词。');
  const images=new Set<string>(), videos=new Set<string>();
  if(params.first_frame_url)images.add(reference(params.first_frame_url,true));
  if(params.reference_video_url)videos.add(reference(params.reference_video_url,false));
  if(params.reference_audio_url)throw new KlingInputError('可灵当前未接入音频参考。');
  for(const values of Object.values(record(variables.inputs))) {
    for(const item of Array.isArray(values)?values:[values]){
      const asset=record(item);
      if(asset.kind==='audio')throw new KlingInputError('可灵当前未接入音频参考。');
      if(asset.kind==='image')images.add(reference(asset.uri,true));
      if(asset.kind==='video'&&!params.reference_video_url)videos.add(reference(asset.uri,false));
    }
  }
  if(image && (videos.size || params.last_frame_url))throw new KlingInputError('可灵图片生成不支持参考视频或尾帧。');
  if(preview){
    if(videos.size || images.size>1 || (params.image_mode && params.image_mode!=='first_frame'))
      throw new KlingInputError('可灵 4.5 Preview 仅支持文字或单张首帧，可另指定尾帧。请移除视频或多图参考。');
    if(params.last_frame_url && !images.size)throw new KlingInputError('可灵 4.5 Preview 需要先提供首帧才能指定尾帧。');
    if(params.dynamic_range && params.dynamic_range!=='sdr')throw new KlingInputError('可灵 4.5 Preview 不支持 HDR，请选择 SDR。');
  }
  if(params.last_frame_url && !preview && adapter!=='kling-video')throw new KlingInputError('可灵 Flash 不支持尾帧。');
  if(images.size+Number(!!params.last_frame_url)>10 || videos.size>5)throw new KlingInputError('可灵最多接收 10 张图片和 5 段参考视频。');
  const [latin,other]=preview?[52000,22000]:image?(images.size>7?[10000,4200]:[50000,21000]):[26000,11000];
  const nonAscii=Array.from(prompt.replace(/[\x00-\x7f]/g,'')).length;
  if((Array.from(prompt).length-nonAscii)/latin+nonAscii/other>1)throw new KlingInputError('可灵提示词过长，请精简描述。');
  const contents:JsonObject[]=[{type:'prompt',text:prompt}];
  const first=!image && choice(params.image_mode,['first_frame','reference_image'],'first_frame')==='first_frame';
  let n=0;
  for(const url of images) {
    const type=first && n===0?'first_frame':'refer_image';
    contents.push({type,url,id:'image_'+(++n)});
  }
  if(params.last_frame_url)contents.push({type:'last_frame',url:reference(params.last_frame_url,true),id:'image_'+(++n)});
  n=0;
  for(const url of videos)contents.push({type:'feature_video',url,id:'video_'+(++n)});
  if(image)return {contents,settings:{
    result_type:'single',n:1,resolution:choice(params.size,KLING_IMAGE_SIZES,'2K').toLowerCase(),
    aspect_ratio:choice(params.aspect_ratio??params.ratio,KLING_IMAGE_RATIOS,'auto')
  }};
  const duration=params.duration??5;
  const allowed=videoDurations(adapter,model);
  if(typeof duration!=='number'||!allowed.includes(duration))throw new KlingInputError('可灵视频时长应为 3 至 '+allowed.at(-1)+' 秒的整数。');
  const resolution=choice(params.resolution,klingResolutions(model),adapter==='kling-flash'?'720p':'1080p');
  const settings:JsonObject={duration,resolution};
  // 4.5 I2V follows the start frame. The text endpoint alone accepts aspect_ratio.
  if(!preview || !images.size)settings.aspect_ratio=choice(params.ratio,['21:9','16:9','9:16','1:1','4:3','3:4','adaptive'],'adaptive');
  if(preview){
    settings.prompt_mode=choice(params.prompt_mode,['director','precision'],'director');
    return images.size ? {contents,settings} : {prompt,settings};
  }
  if(params.dynamic_range==='hdr'){
    if(resolution==='720p')throw new KlingInputError('可灵 HDR 需要 1080p 或 4K。');
    settings.dynamic_range='hdr';
  }
  return {contents,settings};
}

// A query can include multiple tasks and multiple output types. Never attach
// another task's output or a poster frame to the current video node.
export function normalizeKlingResponse(payload:unknown,operation:ProviderOperation,taskId?:string):JsonObject {
  const {code,data}=record(payload);
  if(typeof code!=='number')throw Error('可灵响应缺少状态码。');
  if(code!==0)return {status:'failed',code};
  const poll=operation.method==='GET';
  const item=poll && Array.isArray(data)?data.find(row=>record(row).id===taskId):poll?undefined:data;
  const {id,status,outputs,progress}=record(item);
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,500}$/.test(id)||typeof status!=='string')throw Error('未收到可灵原任务的有效结果。');
  const type=operation.capability==='video.generate'?'video':'image';
  return {id,status,...(progress!=null && {progress}),outputs:status==='succeeded' && Array.isArray(outputs)
    ?outputs.filter(row=>record(row).type===type):[]};
}
