import type {JsonObject,JsonValue} from './model';
import {PROVIDER_MANIFEST_SCHEMA_VERSION,type ProviderManifest,type ProviderOperation} from './providerModel';
import {isPrivateProviderHostname} from './providerUrl';

// Studio IDs are local catalog entries. Only documented template/model fields
// are sent to the platform. Never accept an endpoint from the canvas.
export const LIBLIB_BASE='https://openapi.liblibai.cloud';
export const LIBLIB_IMAGES:Record<string,string>={
  'liblib-dream45':'LibDream 4.5','liblib-dream40':'LibDream 4.0',
  'liblib-dream':'LibDream / LibEdit','liblib-img1':'智能算法 IMG 1',
  'liblib-kontext-pro':'F.1 Kontext Pro','liblib-kontext-max':'F.1 Kontext Max',
  'liblib-star3':'星流 Star-3 Alpha','liblib-qwen':'Qwen Image · 文生图'
};
export const LIBLIB_VIDEOS:Record<string,string>={
  'liblib-kling-video-o1':'可灵 O1 · LiblibAI','liblib-kling-v2-6':'可灵 2.6 · LiblibAI',
  'liblib-kling-v2-5-turbo':'可灵 2.5 Turbo · LiblibAI','liblib-kling-v2-1-master':'可灵 2.1 Master · LiblibAI',
  'liblib-kling-v2-master':'可灵 2 Master · LiblibAI','liblib-kling-v1-6':'可灵 1.6 · LiblibAI'
};
export const LIBLIB_MODELS={...LIBLIB_IMAGES,...LIBLIB_VIDEOS};
export class LiblibInputError extends Error {}
const routes={
  dream45:['seedreamV4','0b6bad2fd350433ebb5abc7eb91f2ec9'],
  dream:['libDream','aa835a39c1a14cfca47c6fc941137c51'],
  edit:['libEdit','cd3a6751086b4483ba5f0523aef53a79'],
  img1:['smart-img1/generate','86c58ea26e9a45bd9f562c6306c17c0f'],
  kontext:['kontext/text2img','fe9928fde1b4491c9b360dd24aa2b115'],
  kontextEdit:['kontext/img2img','1c0a9712b3d84e1b8a9f49514a46d88c'],
  star:['webui/text2img/ultra','5d7e67009b344550bc1aa6ccbfa1d7f4'],
  starEdit:['webui/img2img/ultra','07e00af4fc464c7ab55ff906f8acf1b7'],
  qwen:['webui/text2img','bf085132c7134622895b783b520b39ff'],
  text:['video/kling/text2video','61cd8b60d340404394f2a545eeaf197a'],
  frame:['video/kling/img2video','180f33c6748041b48593030156d2a71d'],
  multi:['video/kling/multiImg2video','ca01e798b4424587b0dfdb98b089da05'],
  omni:['video/kling/omni-video','9f3a7c4e8b2d4f1a9c6e5d7b0a2e4c81']
} as const;
const prefix='api/generate/';
const pollPaths=[prefix+'status',prefix+'webui/status'];
export function liblibPathAllowed(path:string,poll:boolean){
  return poll?pollPaths.includes(path):Object.values(routes).some(([suffix])=>path===prefix+suffix);
}
export function createLiblibManifest():ProviderManifest{
  const m:ProviderManifest={id:'liblibai',schemaVersion:PROVIDER_MANIFEST_SCHEMA_VERSION,version:1,title:'LibTV · LiblibAI',
    status:'approved',metadataCapabilityMaps:[],capabilityRules:[],operations:{}};
  for(const kind of ['image','video'] as const){
    const image=kind==='image',capability=image?'image.generate':'video.generate';
    const pollOperationId=kind+'.poll';
    const shared={capability,method:'POST',requestKind:'json',responseKind:'json',responseAdapter:'liblib-media'} as const;
    m.capabilityRules.push({capability,operationId:capability,remoteIdIncludes:Object.keys(image?LIBLIB_IMAGES:LIBLIB_VIDEOS)});
    const mapping={statusPath:'state',taskIdPath:'id',progressPath:'progress',outputPaths:['url'],
      statusMap:{queued:['1'],running:['2','3','4'],succeeded:['5'],failed:['6','7']}};
    m.operations[capability]={...shared,id:capability,path:prefix+routes[image?'dream45':'text'][0],
      requestAdapter:image?'liblib-image':'liblib-video',jobMapping:{...mapping,pollOperationId}};
    m.operations[pollOperationId]={...shared,id:pollOperationId,path:pollPaths[0],requestAdapter:'liblib-poll',jobMapping:mapping};
  }
  return m;
}
const record=(v:unknown):JsonObject=>v && typeof v==='object'&&!Array.isArray(v)?v as JsonObject:{};
function option(value:JsonValue|undefined,values:string[],fallback:string){
  if(value===undefined||value==='')return fallback;
  if(typeof value!=='string'||!values.includes(value))throw new LiblibInputError('LiblibAI 参数不兼容，请选择 '+values.join('、')+'。');
  return value;
}
function media(value:unknown){
  if(typeof value==='string'&&value.length<=8192 && URL.canParse(value)){
    const u=new URL(value);
    if(u.protocol==='https:'&&!u.username&&!u.password&&!isPrivateProviderHostname(u.hostname))return u.href;
  }
  throw new LiblibInputError('LiblibAI 需要公网 HTTPS 素材链接。本地素材需配置 Studio 公网签名地址。');
}
function request(route:keyof typeof routes,generateParams:JsonObject):{path:string;body:JsonObject}{
  const [suffix,templateUuid]=routes[route];
  return {path:prefix+suffix,body:{templateUuid,generateParams}};
}
const dimensions:Record<string,number[]>={
  '1:1':[2048,2048],'16:9':[2560,1440],'9:16':[1440,2560],'4:3':[2304,1728],'3:4':[1728,2304]
};
export function liblibRatios(model:string){
  if(model==='liblib-img1')return ['auto','1:1','2:3','3:2'];
  if(model==='liblib-star3')return ['1:1','3:4','4:3'];
  if(model.startsWith('liblib-kontext-'))return [...Object.keys(dimensions),'2:3','3:2','9:21','21:9'];
  if(model==='liblib-dream')return [];
  return Object.keys(dimensions);
}
function imageRequest(id:string,prompt:string,images:string[],p:JsonObject){
  if(p.size || p.image_mode==='first_last_frame')throw new LiblibInputError('LiblibAI 图片请清除其他平台的尺寸或首尾帧设置。');
  const ratio=option(p.aspect_ratio??p.ratio,liblibRatios(id),id==='liblib-img1'?'auto':'1:1');
  const base={prompt,imgCount:1},count=images.length;
  const limit=({'liblib-dream45':14,'liblib-dream40':10,'liblib-img1':8,'liblib-kontext-max':4,'liblib-qwen':0} as Record<string,number>)[id]??1;
  if(count>limit)throw new LiblibInputError(limit?'此 LiblibAI 型号最多接收 '+limit+' 张参考图。':'Qwen Image 仅支持文生图，请移除参考图。');
  if((id==='liblib-qwen'||id==='liblib-star3') && /[^\x00-\x7f]/.test(prompt))
    throw new LiblibInputError('当前模型要求英文提示词，中文创作请选择 LibDream 或 IMG 1。');
  if(id==='liblib-dream45'||id==='liblib-dream40'){
    const [width,height]=dimensions[ratio];
    return request('dream45',{...base,model:id==='liblib-dream45'?'doubao-seedream-4-5-251128':'doubao-seedream-4-0-250828',
      width,height,sequentialImageGeneration:'disabled',...(count&&{referenceImages:images})});
  }
  if(id==='liblib-dream')return count?request('edit',{...base,image_urls:images,scale:0.5}):request('dream',{...base,width:1328,height:1328,scale:2.5});
  if(id.startsWith('liblib-kontext-'))return request(count?'kontextEdit':'kontext',{...base,model:id.endsWith('-max')?'max':'pro',aspectRatio:ratio,guidance_scale:3.5,...(count&&{image_list:images})});
  const aspectRatio=ratio==='auto'?'auto':ratio==='1:1'?'square':['3:4','2:3'].includes(ratio)?'portrait':'landscape';
  if(id==='liblib-img1')return request('img1',{...base,aspectRatio,quality:'normal',...(count&&{image_list:images})});
  if(id==='liblib-star3')return count?request('starEdit',{...base,sourceImage:images[0],steps:30,denoisingStrength:0.5}):request('star',{...base,steps:30,aspectRatio});
  const [width,height]=({'1:1':[1328,1328],'16:9':[1664,928],'9:16':[928,1664],'4:3':[1472,1140],'3:4':[1140,1472]} as Record<string,number[]>)[ratio];
  return request('qwen',{...base,width,height,checkPointId:'75e0be0c93b34dd8baeec9c968013e0c',steps:30,sampler:1,cfgScale:4});
}
export function liblibEndFrame(model?:string){return model==='liblib-kling-v1-6'||model==='liblib-kling-video-o1';}
export function buildLiblibRequest(adapter:'liblib-image'|'liblib-video',vars:JsonObject){
  const id=vars.modelId, image=adapter==='liblib-image';
  if(typeof id!=='string'||!Object.hasOwn(image?LIBLIB_IMAGES:LIBLIB_VIDEOS,id))throw new LiblibInputError('LiblibAI 模型与节点类型不匹配。');
  const p=record(vars.params),prompt=typeof vars.prompt==='string'?vars.prompt.trim():'';
  const urls=new Set<string>();
  if(p.first_frame_url)urls.add(media(p.first_frame_url));
  if(p.reference_audio_url||p.reference_video_url)throw new LiblibInputError('LiblibAI 当前接入仅支持文字及图片参考。');
  for(const item of Object.values(record(vars.inputs)).flat()){
    const asset=record(item);
    if(asset.kind==='image')urls.add(media(asset.uri));
    if(asset.kind==='video'||asset.kind==='audio')throw new LiblibInputError('请移除音视频参考，或改用支持该输入的接口。');
  }
  const images=[...urls];
  const max=id==='liblib-kling-video-o1'||(id==='liblib-kling-v2-6'&&!images.length)?2500:2000;
  if(!prompt||Array.from(prompt).length>max)throw new LiblibInputError('请填写不超过 '+max+' 字符的 LiblibAI 提示词。');
  const last=p.last_frame_url?media(p.last_frame_url):undefined;
  if(last&&(!images.length||!liblibEndFrame(id)))throw new LiblibInputError('指定尾帧需提供首帧并使用可灵 1.6 或 O1。');
  if(image)return imageRequest(id,prompt,images,p);
  const duration=p.duration??5;
  if(duration!==5&&duration!==10)throw new LiblibInputError('LiblibAI 可灵支持 5 秒或 10 秒。');
  if(p.resolution || p.dynamic_range==='hdr')throw new LiblibInputError('请清除分辨率和 HDR，使用 LiblibAI 标准或专家模式。');
  const model=id.slice('liblib-'.length),omni=model==='kling-video-o1';
  const multi=option(p.image_mode,['first_frame','reference_image'],'first_frame')==='reference_image';
  if(multi && (!images.length || last || !liblibEndFrame(id) || images.length>(omni?7:4)))
    throw new LiblibInputError('多图参考请选可灵 1.6 或 O1，添加参考图并移除尾帧。');
  if(!multi && images.length>1)throw new LiblibInputError('首帧只能有一张，请切换多图参考。');
  const mode=option(p.mode,['std','pro'],omni||model==='kling-v2-5-turbo'?'pro':'std');
  if((model==='kling-v2-5-turbo'||last&&!omni)&&mode!=='pro')throw new LiblibInputError('可灵 2.5 Turbo 和 1.6 首尾帧需选择专家模式。');
  const base={model,prompt,duration:String(duration),mode};
  const aspectRatio=option(p.ratio,['16:9','9:16','1:1'],'16:9');
  if(omni)return request('omni',{...base,...(!images.length||multi?{aspectRatio}:{}),...(images.length&&{
    images:multi?images.map(image_url=>({image_url})):[{image_url:images[0],type:'start_frame'},...(last?[{image_url:last,type:'end_frame'}]:[])]
  })});
  if(multi)return request('multi',{...base,aspectRatio,referenceImages:images});
  const sound:JsonObject=model==='kling-v2-6'?{sound:p.generate_audio===true?'on':'off'}:{};
  if(!images.length)return request('text',{...base,aspectRatio,...sound});
  return request('frame',{...base,...sound,...(model==='kling-v2-6'?{image:images[0]}:{startFrame:images[0]}),...(last&&{endFrame:last})});
}

const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(id);
export function liblibPoll(model?:string,id?:string){
  if(!validId(id))throw new LiblibInputError('LiblibAI 查询需要原任务 ID。');
  return {path:pollPaths[model==='liblib-star3'?1:0],body:{generateUuid:id}};
}
export function normalizeLiblib(payload:unknown,op:ProviderOperation,taskId?:string):JsonObject{
  const {code,data}=record(payload);
  if(typeof code!=='number'||!Number.isSafeInteger(code))throw Error('LiblibAI 响应缺少状态码。');
  if(code!==0)return {state:6,code};
  const task=record(data),id=task.generateUuid;
  if(!validId(id))throw Error('LiblibAI 响应缺少任务 ID。');
  if(op.requestAdapter!=='liblib-poll')return {id,state:1};
  if(id!==taskId)throw Error('LiblibAI 返回的任务 ID 不一致。');
  const state=task.generateStatus;
  if(typeof state!=='number'||![1,2,3,4,5,6,7].includes(state))throw Error('LiblibAI 状态未知。');
  if(state!==5)return {id,state,...(task.percentCompleted!=null && {progress:task.percentCompleted})};
  const video=op.capability==='video.generate',list=video?task.videos:task.images;
  const item=Array.isArray(list)?list.map(record).find(row=>row.auditStatus===3):undefined;
  if(!item)return {id,state:6};
  const url=media(video?item.videoUrl:item.imageUrl);
  if(new URL(url).origin===LIBLIB_BASE||/[?&](?:AccessKey|SignatureNonce)=/i.test(url))throw Error('LiblibAI 返回了请求签名。');
  return {id,state,url,progress:1};
}
