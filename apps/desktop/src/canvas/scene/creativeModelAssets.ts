import{z}from'zod';
import{webModelingPlanSchema,type WebModelingPlan}from'@jarvis/runtime/videoStudio/browser';
import{modelAssetScene}from'./modelAssetScene';
import type{createModelAssetService}from'./modelAssetService';
export const creativeModelNeedSchema=z.object({objectName:z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/),keywords:z.array(z.string().regex(/^[a-z][a-z -]{1,39}$/)).min(1).max(4),location:z.tuple([z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4)]),rotation:z.tuple([z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4)]).optional(),scale:z.number().finite().min(.05).max(3).default(1)}).strict();
/** Model chooses semantic needs; only host catalogue IDs/validated data become assets. */
export async function bindCreativeModels(plan:WebModelingPlan,needs:z.infer<typeof creativeModelNeedSchema>[],options:{models:ReturnType<typeof createModelAssetService>;online:boolean;signal:AbortSignal;current:()=>Promise<unknown>;event:(phase:string,message:string,key?:string)=>Promise<void>}){
 const next=structuredClone(plan);if(new Set(needs.map(n=>n.objectName)).size!==needs.length)throw Error('NODE_AGENT_TASK_MODEL_NEEDS_CONFLICT');
 for(const need of needs){
  // Never silently replace a generated primitive or an already-authored object.
  if(next.objects.some(o=>o.name===need.objectName||o.name.startsWith(need.objectName+'-')))throw Error('NODE_AGENT_TASK_MODEL_NEEDS_CONFLICT');
  await options.current();await options.event('search','通用模型词：'+need.keywords.join(', '));
  const found=await options.models.search(need.keywords.join(' '),options.online,options.signal);await options.current();
  if(!found.candidates.length)throw Error('NODE_AGENT_TASK_MODEL_ASSET_NO_MATCH');
  const selected=found.candidates[0];await options.event('selected',selected.name+' / '+selected.sourceUrl);
  const asset=await options.models.acquire(selected.id,options.online,options.signal);await options.current();
  // Reuse the already validated import conversion, but discard its staging camera/lights.
  const imported=modelAssetScene('',asset);
  for(const [i,o]of imported.objects.entries()){
   const object={...o,name:`${need.objectName}-${i}`,bodyGroup:need.objectName,bodyType:'fixed' as const,location:need.location,rotation:need.rotation??[0,0,0],scale:[need.scale,need.scale,need.scale]};
   next.objects.push(object as typeof o);
  }
  await options.event('imported',asset.record.authors.join(', ')+' / CC0-1.0 / 真实网格 '+asset.decoded.vertices+' 顶点 / '+asset.decoded.faces+' 面；模型规划位置与原UV/材质；无基础几何替身',asset.record.key);
 }
 return webModelingPlanSchema.parse(next);
}
