import{z}from'zod';
import{webModelingPlanSchema,type WebModelingPlan}from'@jarvis/runtime/videoStudio/browser';
import{modelAssetScene}from'./modelAssetScene';
import type{createModelAssetService}from'./modelAssetService';
import {subjectMentions} from './modelSubjects';
import {buildLocalSubject} from './localSubjectModel';
import {subjectOccurrences} from './modelSubjects';
import {originalPrompt} from './localObjectBindings';
export const creativeModelNeedSchema=z.object({objectName:z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/),keywords:z.array(z.string().regex(/^[a-z][a-z -]{1,39}$/)).min(1).max(4),location:z.tuple([z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4)]),rotation:z.tuple([z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4)]).optional(),scale:z.number().finite().min(.05).max(3).default(1),sourceSpan:z.object({start:z.number().int().min(0),end:z.number().int().min(1).max(12000)}).strict().optional()}).strict();
/** Model chooses semantic needs; only host catalogue IDs/validated data become assets. */
export async function bindCreativeModels(plan:WebModelingPlan,needs:z.infer<typeof creativeModelNeedSchema>[],options:{models:ReturnType<typeof createModelAssetService>;online:boolean;signal:AbortSignal;current:()=>Promise<unknown>;sourceRequest?:string;reserveWork?:()=>Promise<void>;event:(phase:string,message:string,key?:string)=>Promise<void>}){
 const next=structuredClone(plan);if(new Set(needs.map(n=>n.objectName)).size!==needs.length)throw Error('NODE_AGENT_TASK_MODEL_NEEDS_CONFLICT');
 const usedMentions=new Set<number>();
 const bindingNeeds=needs.map(need=>{
  const kinds=subjectMentions(need.keywords.join(' ')),kind=kinds.length===1?kinds[0]:undefined;
  if(options.sourceRequest!==undefined&&!kind)throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
  const matches=options.sourceRequest===undefined?[]:subjectOccurrences(options.sourceRequest).filter(o=>o.kind===kind);
  const span=need.sourceSpan??(matches.length===1&&needs.filter(n=>subjectMentions(n.keywords.join(' ')).includes(kind!)).length===1?{start:matches[0].start,end:matches[0].end}:undefined);
  // Without a unique original occurrence this finite importer must not guess
  // which instance a role meant, or attach two imports to one source mention.
  if(options.sourceRequest!==undefined&&(!span||span.start>=span.end||span.end>options.sourceRequest.length||!options.sourceRequest.slice(span.start,span.end).trim()||needs.some(n=>n!==need&&n.sourceSpan?.start===span.start&&n.sourceSpan.end===span.end)))throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
  if(options.sourceRequest!==undefined&&span&&kind&&!subjectMentions(options.sourceRequest.slice(span.start,span.end)).includes(kind))throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
  let mention=span;
  if(options.sourceRequest!==undefined&&span&&kind){
   const covered=matches.filter(o=>o.start>=span.start&&o.end<=span.end);
   if(covered.length!==1||usedMentions.has(covered[0].start))throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
   usedMentions.add(covered[0].start);mention={start:covered[0].start,end:covered[0].end};
  }
  let n=1;while(next.objectBindings?.some(b=>b.id===`object-${need.objectName}-${n}`))n++;
  return{id:`object-${need.objectName}-${n}`,kind:kind??'model',prompts:options.sourceRequest!==undefined&&mention?[originalPrompt(options.sourceRequest,mention.start,mention.end,'new')]:[]};
 });
 const anchor=(index:number)=>{
  const need=needs[index],members=next.objects.filter(o=>o.name===need.objectName||o.name.startsWith(need.objectName+'-'));
  next.objectBindings=[...next.objectBindings??[],{...bindingNeeds[index],memberNames:members.map(o=>o.name)}];
 };
 for(const [index,need]of needs.entries()){
  // Never silently replace a generated primitive or an already-authored object.
  if(next.objects.some(o=>o.name===need.objectName||o.name.startsWith(need.objectName+'-')))throw Error('NODE_AGENT_TASK_MODEL_NEEDS_CONFLICT');
  await options.current();await options.event('search','通用模型词：'+need.keywords.join(', '));
  const found=await options.models.search(need.keywords.join(' '),options.online,options.signal);await options.current();
  // An offline catalogue entry is not a usable cached asset. Check candidates
  // independently; integrity/license/network failures must not become no-match.
  let asset:Awaited<ReturnType<typeof options.models.acquire>>|undefined;
  for(const candidate of found.candidates){
   options.signal.throwIfAborted();
   try{asset={...await options.models.resolve(`phm_${candidate.id}_2k`),cacheHit:true};break;}
   catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
  for(const candidate of asset||!options.online?[]:found.candidates.slice(0,3)){
   try{asset=await options.models.acquire(candidate.id,options.online,options.signal);break;}
   catch(error){options.signal.throwIfAborted();if(!options.online&&error instanceof Error&&error.message==='MODEL_OFFLINE_CACHE_MISS')continue;throw error;}
  }
  await options.current();
  if(!asset){
   const kinds=subjectMentions(need.keywords.join(' '));
   await options.event('no-match',found.candidates.length?'匹配目录中没有已校验的可用缓存；联网状态保持不变':'未找到类别匹配的合规模型');
   if(kinds.length!==1||!['person','bowl','vase','lamp'].includes(kinds[0])){
    await options.event('missing','缺项：'+need.objectName+'；本机工具尚不支持该对象。未组装或渲染不完整场景。');
    throw Error('NODE_AGENT_TASK_LOCAL_MODEL_UNSUPPORTED');
   }
   await options.reserveWork?.();
   const objects=await buildLocalSubject(kinds[0],need.objectName,options.signal);await options.current();
   for(const object of objects)next.objects.push({...object,location:need.location,rotation:need.rotation??[0,0,0],scale:[need.scale,need.scale,need.scale]});
   anchor(index);
   await options.event('modeled','本机可信曲线工具补建 '+need.objectName+'：'+objects.length+' 个可编辑网格部件；原创程序建模与独立材质，不是扫描素材或模型推理；未作审美认可。');
   continue;
  }
  await options.event('selected',asset.record.name+' / '+asset.record.sourceUrl+' / 单项 CC0、格式与字节已核验');
  // Reuse the already validated import conversion, but discard its staging camera/lights.
  const imported=modelAssetScene('',asset);
  for(const [i,o]of imported.objects.entries()){
   const object={...o,name:`${need.objectName}-${i}`,prompt:`cc0-subject:${subjectMentions(need.keywords.join(' '))[0]??'unknown'}; ${asset.record.sourceUrl}`,bodyGroup:need.objectName,bodyType:'fixed' as const,location:need.location,rotation:need.rotation??[0,0,0],scale:[need.scale,need.scale,need.scale]};
   next.objects.push(object as typeof o);
  }
  anchor(index);
  await options.event('imported',asset.record.authors.join(', ')+' / CC0-1.0 / 真实网格 '+asset.decoded.vertices+' 顶点 / '+asset.decoded.faces+' 面；模型规划位置与原UV/材质；无基础几何替身',asset.record.key);
 }
 return webModelingPlanSchema.parse(next);
}
