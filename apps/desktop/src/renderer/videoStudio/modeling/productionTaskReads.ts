import type {BlenderProductionTask,WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
type Task=BlenderProductionTask&{plan?:WebModelingPlan};
// Only unfinished reads are shared. Weak host identity prevents cross-host reuse;
// project/node/task identity prevents cross-project results from being coalesced.
const hosts=new WeakMap<VideoStudioBridge,Map<string,Promise<Task|undefined>>>();
export async function readProductionTask(api:VideoStudioBridge,projectId:string,nodeId:string,id:string,
 options:{fresh?:boolean;valid?:()=>boolean}={}):Promise<Task|undefined>{
 let reads=hosts.get(api);if(!reads){reads=new Map();hosts.set(api,reads)}
 const key=JSON.stringify([projectId,nodeId,id]);
 if(options.fresh){
  const pending=reads.get(key);
  if(pending)await pending.catch(()=>undefined);
 }
 if(options.valid&&!options.valid())return;
 const pending=reads.get(key);if(pending)return pending;
 if(!api.getBlenderProduction)return;
 const request=Promise.resolve(api.getBlenderProduction!({projectId,id}));
 reads.set(key,request);
 const clear=()=>{if(reads!.get(key)===request)reads!.delete(key)};
 void request.then(clear,clear);
 return request;
}
