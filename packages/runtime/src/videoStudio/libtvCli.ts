import {PROVIDER_MANIFEST_SCHEMA_VERSION,type ProviderManifest} from './providerModel';
import type {JsonObject} from './model';

export const LIBTV_CLI='studio-libtv-cli';
export const LIBTV_PREFIX='libtv-cli-';
export const libtvConnection=(id:string)=>/^libtv-cli-[a-f0-9]{24}$/.test(id);
export type LibTVKind='image'|'video';
export type LibTVStatus={installed:boolean;loggedIn:boolean;version?:string;connectionId?:string;images:number;videos:number;error?:string};
export type LibTVSpec={single?:boolean;key:string;name:string;kind:LibTVKind;durations:number[];ratios:string[];resolutions:string[];modes:Record<string,number[]>;maxLength:number};
export class LibTVError extends Error {}
export function libtvManifest():ProviderManifest {
  const manifest:ProviderManifest={id:LIBTV_CLI,schemaVersion:PROVIDER_MANIFEST_SCHEMA_VERSION,title:'LibTV CLI',version:1,
    status:'approved',metadataCapabilityMaps:[],capabilityRules:[],operations:{}};
  for(const kind of ['image','video'] as const){
    const id='libtv.'+kind;
    manifest.operations[id]={id,capability:kind==='image'?'image.generate':'video.generate',method:'POST',path:kind,
      requestKind:'json',responseKind:'json',requestAdapter:kind==='image'?'libtv-image':'libtv-video',jobMapping:{outputPaths:[]}};
  }
  return manifest;
}
export function seedanceReferenceLimit(model:string){
  if(!/^libtv-video-star-video2\.[56](-flash)?$/.test(model))return undefined;
  return model.endsWith('-flash')?10:30;
}

export function cliVideoSeconds(model:string) {
  const range=(min:number,max:number)=>Array.from({length:max-min+1},(_,i)=>min+i);
  if(model==='libtv-video-kling-v4-5')return range(3,45);
  if(seedanceReferenceLimit(model))return range(4,30);
  return [];
}
export function libtvParams(spec:LibTVSpec,p:JsonObject,count:number){
  const settings:string[]=['model='+spec.name];
  const set=(name:string,value:unknown)=>settings.push(name+'='+String(value));
  const video=spec.kind==='video';
  if(spec.single)set('count',1);
  let mode='';
  if(video){
    const duration=p.duration??5;
    if(typeof duration!=='number'||!spec.durations.includes(duration))throw new LibTVError('请按 LibTV 模型支持的时长设置视频。');
    set('duration',duration);
    if(!count){
      if(p.image_mode==='reference_image'||p.last_frame_url)throw new LibTVError('请先选择 LibTV 参考图。');
      mode='text2video';
    }
    else if(p.image_mode==='reference_image')mode=spec.modes.image2video?'image2video':'mixed2video';
    else if(p.last_frame_url||p.endFrameAssetId||spec.modes.frames2video)mode='frames2video';
    else mode='singleImage2video';
    if(count){
      const limits=spec.modes[mode];
      if(!limits||count<limits[0]||count>limits[1]||(mode==='frames2video'&&count===2&&!p.last_frame_url&&!p.endFrameAssetId))
        throw new LibTVError('该 LibTV 视频模式与参考图数量不匹配，请核对首尾帧。');
    }
    set('modeType',mode);
  }else if(count){
    const limits=spec.modes.image2image;
    if(!limits||count<limits[0]||count>limits[1])throw new LibTVError('当前 LibTV 图片模型不支持这些参考图。');
  }
  const ratio=p.aspect_ratio??p.ratio;
  if(ratio&&mode!=='frames2video'&&mode!=='singleImage2video'){
    if(typeof ratio!=='string'||!spec.ratios.includes(ratio))throw new LibTVError('当前 LibTV 模型不支持此画幅。');
    set('ratio',ratio);
  }
  const resolution=video?p.resolution:p.size;
  if(resolution){
    if(typeof resolution!=='string'||!spec.resolutions.includes(resolution))throw new LibTVError('当前 LibTV 模型不支持该分辨率。');
    set('resolution',resolution);
  }
  return settings;
}

// Model-facing placeholders are local, one-based indices. Only the host can
// turn them into native references, using the current upload receipts.
export function pictureToken(index:number){return '{{图'+index+'}}';}
export function validatePictureTokens(prompt:string,count:number){
  if(/\{\{\s*Node\b/i.test(prompt))throw new LibTVError('请使用本地图片编号，不能引用远端节点。');
  const found=new Set<number>();
  const rest=prompt.replace(/\{\{图([1-9]\d*)\}\}/g,(_,n:string)=>{
    if(Number(n)>count)throw new LibTVError('图'+n+' 没有对应上传图片，未生成。');
    found.add(Number(n));return '';
  });
  if(/\{\{\s*图/.test(rest))throw new LibTVError('图片占位符格式应为 {{图1}}。');
  if(found.size && found.size!==count)throw new LibTVError('请逐张标注图片编号和用途，不能遗漏参考图。');
  return found.size>0;
}
export function bindPictureTokens(prompt:string,keys:string[]){
  if(!validatePictureTokens(prompt,keys.length))return prompt;
  if(keys.some(k=>!/^[A-Za-z0-9][\w.-]{0,159}$/.test(k))||new Set(keys).size!==keys.length)
    throw new LibTVError('参考图上传回执重复或无效，未提交生成。');
  return prompt.replace(/\{\{图([1-9]\d*)\}\}/g,(_,n:string)=>'图'+n+'{{Node '+keys[Number(n)-1]+'}}');
}
